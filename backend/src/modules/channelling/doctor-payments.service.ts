import { In, type EntityManager } from 'typeorm';
import { AppDataSource } from '../../config/data-source.js';
import type { ChannelBooking } from '../../database/entities/ChannelBooking.js';
import type { ChannelSession } from '../../database/entities/ChannelSession.js';
import { DoctorFeeEntry } from '../../database/entities/DoctorFeeEntry.js';
import { DoctorFeePayout } from '../../database/entities/DoctorFeePayout.js';
import { DoctorFeePayoutLine } from '../../database/entities/DoctorFeePayoutLine.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import { nextSequenceNumber } from '../patients/services/number-sequence.service.js';
import { doctorNames, fromCents, num, patientNames, toCents } from './channelling.shared.js';
import type { FeeEntryInput, FeeQuery, FeeReportQuery, PayoutInput, PayoutQuery } from './channelling.validators.js';

const entryRepo = () => AppDataSource.getRepository(DoctorFeeEntry);
const payoutRepo = () => AppDataSource.getRepository(DoctorFeePayout);

const serializeEntry = (e: DoctorFeeEntry) => ({ ...e, amount: num(e.amount) });
const serializePayout = (p: DoctorFeePayout) => ({ ...p, totalAmount: num(p.totalAmount) });

async function decorateEntries(entries: DoctorFeeEntry[]) {
  const [doctors, patients] = await Promise.all([doctorNames(entries.map((e) => e.doctorId)), patientNames(entries.map((e) => e.patientId ?? 0))]);
  return entries.map((e) => ({ ...serializeEntry(e), doctorName: doctors.get(e.doctorId)?.name ?? null, patientName: e.patientId ? patients.get(e.patientId)?.name ?? null : null }));
}

async function assertDoctor(manager: EntityManager, doctorId: number) {
  const rows: unknown[] = await manager.query('SELECT id FROM doctor_master WHERE id = ?', [doctorId]);
  if (!rows.length) throw new NotFoundError('Doctor not found');
}

/** Accrue the doctor's share of a paid channelling booking. Idempotent per booking. */
export async function accrueBookingFee(manager: EntityManager, booking: ChannelBooking, session: ChannelSession, userId: number) {
  if (toCents(booking.doctorFee) <= 0) return null;
  const repo = manager.getRepository(DoctorFeeEntry);
  const existing = await repo.findOneBy({ bookingId: booking.id });
  if (existing) return existing;
  return repo.save(repo.create({
    doctorId: session.doctorId, source: 'channelling', bookingId: booking.id, patientId: booking.patientId,
    reference: `Channelling ${booking.bookingRef} · ${session.sessionCode} #${booking.bookingNumber}`, serviceDate: session.sessionDate,
    amount: booking.doctorFee, status: 'due', payoutId: null, notes: null, createdByUserId: userId,
  }));
}

/** Cancel the doctor fee accrued for a booking. Refuses when it has already been paid out to the doctor. */
export async function releaseBookingFee(manager: EntityManager, bookingId: number, reason: string, userId: number) {
  const repo = manager.getRepository(DoctorFeeEntry);
  const entry = await repo.createQueryBuilder('e').setLock('pessimistic_write').where('e.booking_id = :bookingId', { bookingId }).getOne();
  if (!entry || entry.status === 'cancelled') return;
  if (entry.status === 'paid') throw new ConflictError('The doctor fee for this booking has already been paid out; cancel the payout first');
  Object.assign(entry, { status: 'cancelled', cancelReason: reason.slice(0, 500), cancelledByUserId: userId, cancelledAt: new Date() });
  await repo.save(entry);
}

/** Keep a due channelling fee entry aligned with a transferred booking. */
export async function moveBookingFee(manager: EntityManager, booking: ChannelBooking, session: ChannelSession) {
  const repo = manager.getRepository(DoctorFeeEntry);
  const entry = await repo.createQueryBuilder('e').setLock('pessimistic_write').where('e.booking_id = :bookingId', { bookingId: booking.id }).getOne();
  if (!entry || entry.status !== 'due') return;
  entry.serviceDate = session.sessionDate;
  entry.reference = `Channelling ${booking.bookingRef} · ${session.sessionCode} #${booking.bookingNumber}`;
  await repo.save(entry);
}

export const doctorPaymentsService = {
  async listEntries(q: FeeQuery) {
    const qb = entryRepo().createQueryBuilder('e').orderBy('e.service_date', 'DESC').addOrderBy('e.id', 'DESC').take(500);
    if (q.doctorId) qb.andWhere('e.doctor_id = :doctorId', { doctorId: q.doctorId });
    if (q.status) qb.andWhere('e.status = :status', { status: q.status });
    if (q.source) qb.andWhere('e.source = :source', { source: q.source });
    if (q.from) qb.andWhere('e.service_date >= :from', { from: q.from });
    if (q.to) qb.andWhere('e.service_date <= :to', { to: q.to });
    if (q.search) qb.andWhere('e.reference LIKE :search', { search: `%${q.search}%` });
    return decorateEntries(await qb.getMany());
  },

  async createEntry(input: FeeEntryInput, userId: number) {
    return AppDataSource.transaction(async (manager) => {
      await assertDoctor(manager, input.doctorId);
      if (input.patientId) {
        const rows: unknown[] = await manager.query('SELECT id FROM patients WHERE id = ?', [input.patientId]);
        if (!rows.length) throw new NotFoundError('Patient not found');
      }
      const repo = manager.getRepository(DoctorFeeEntry);
      const saved = await repo.save(repo.create({ doctorId: input.doctorId, source: input.source, bookingId: null, patientId: input.patientId ?? null, reference: input.reference, serviceDate: input.serviceDate, amount: input.amount.toFixed(2), status: 'due', payoutId: null, notes: input.notes || null, createdByUserId: userId }));
      return serializeEntry(saved);
    });
  },

  async cancelEntry(id: number, reason: string, userId: number) {
    return AppDataSource.transaction(async (manager) => {
      const repo = manager.getRepository(DoctorFeeEntry);
      const entry = await repo.createQueryBuilder('e').setLock('pessimistic_write').where('e.id = :id', { id }).getOne();
      if (!entry) throw new NotFoundError('Fee entry not found');
      if (entry.source === 'channelling') throw new ConflictError('Channelling fees follow their booking; cancel or refund the booking instead');
      if (entry.status !== 'due') throw new ConflictError(`Only due entries can be cancelled (entry is ${entry.status})`);
      Object.assign(entry, { status: 'cancelled', cancelReason: reason, cancelledByUserId: userId, cancelledAt: new Date() });
      return serializeEntry(await repo.save(entry));
    });
  },

  async listPayouts(q: PayoutQuery) {
    const qb = payoutRepo().createQueryBuilder('p').orderBy('p.payout_date', 'DESC').addOrderBy('p.id', 'DESC').take(500);
    if (q.doctorId) qb.andWhere('p.doctor_id = :doctorId', { doctorId: q.doctorId });
    if (q.status) qb.andWhere('p.status = :status', { status: q.status });
    if (q.from) qb.andWhere('p.payout_date >= :from', { from: q.from });
    if (q.to) qb.andWhere('p.payout_date <= :to', { to: q.to });
    const payouts = await qb.getMany();
    const doctors = await doctorNames(payouts.map((p) => p.doctorId));
    return payouts.map((p) => ({ ...serializePayout(p), doctorName: doctors.get(p.doctorId)?.name ?? null }));
  },

  async getPayout(id: number) {
    const payout = await payoutRepo().findOneBy({ id });
    if (!payout) throw new NotFoundError('Payout not found');
    const lines = await AppDataSource.getRepository(DoctorFeePayoutLine).find({ where: { payoutId: id }, order: { id: 'ASC' } });
    const entries = lines.length ? await entryRepo().findBy({ id: In(lines.map((l) => l.entryId)) }) : [];
    const decorated = new Map((await decorateEntries(entries)).map((e) => [e.id, e]));
    const doctors = await doctorNames([payout.doctorId]);
    return { ...serializePayout(payout), doctorName: doctors.get(payout.doctorId)?.name ?? null, lines: lines.map((l) => ({ id: l.id, entryId: l.entryId, amount: num(l.amount), entry: decorated.get(l.entryId) ?? null })) };
  },

  async createPayout(input: PayoutInput, userId: number) {
    const id = await AppDataSource.transaction(async (manager) => {
      await assertDoctor(manager, input.doctorId);
      const entries = await manager.getRepository(DoctorFeeEntry).createQueryBuilder('e').setLock('pessimistic_write').where('e.id IN (:...ids)', { ids: input.entryIds }).orderBy('e.id', 'ASC').getMany();
      if (entries.length !== input.entryIds.length) throw new NotFoundError('One or more fee entries were not found');
      const foreign = entries.filter((e) => e.doctorId !== input.doctorId);
      if (foreign.length) throw new ValidationError('All selected entries must belong to the selected doctor');
      const notDue = entries.filter((e) => e.status !== 'due' || e.payoutId != null);
      if (notDue.length) throw new ConflictError(`Entries already settled or cancelled: ${notDue.map((e) => e.id).join(', ')}`);
      const totalCents = entries.reduce((sum, e) => sum + toCents(e.amount), 0);
      if (totalCents <= 0) throw new ValidationError('Payout total must be greater than zero');
      const payoutNumber = await nextSequenceNumber(manager, 'DOCTOR_FEE_PAYOUT', 'DFP');
      const payout = await manager.getRepository(DoctorFeePayout).save(manager.getRepository(DoctorFeePayout).create({
        payoutNumber, doctorId: input.doctorId, payoutDate: input.payoutDate, totalAmount: fromCents(totalCents), paymentMethod: input.paymentMethod,
        paymentReference: input.paymentReference || null, notes: input.notes || null, status: 'paid', createdByUserId: userId,
      }));
      await manager.getRepository(DoctorFeePayoutLine).save(entries.map((e) => manager.getRepository(DoctorFeePayoutLine).create({ payoutId: payout.id, entryId: e.id, amount: e.amount })));
      await manager.getRepository(DoctorFeeEntry).update({ id: In(entries.map((e) => e.id)) }, { status: 'paid', payoutId: payout.id });
      return payout.id;
    });
    return this.getPayout(id);
  },

  async cancelPayout(id: number, reason: string, userId: number) {
    await AppDataSource.transaction(async (manager) => {
      const repo = manager.getRepository(DoctorFeePayout);
      const payout = await repo.createQueryBuilder('p').setLock('pessimistic_write').where('p.id = :id', { id }).getOne();
      if (!payout) throw new NotFoundError('Payout not found');
      if (payout.status === 'cancelled') throw new ConflictError('Payout is already cancelled');
      const entries = await manager.getRepository(DoctorFeeEntry).createQueryBuilder('e').setLock('pessimistic_write').where('e.payout_id = :id', { id }).getMany();
      if (entries.length) await manager.getRepository(DoctorFeeEntry).update({ id: In(entries.map((e) => e.id)) }, { status: 'due', payoutId: null });
      Object.assign(payout, { status: 'cancelled', cancelReason: reason, cancelledByUserId: userId, cancelledAt: new Date() });
      await repo.save(payout);
    });
    return this.getPayout(id);
  },

  /** Fees accrued (by service date) and payouts made (by payout date) in a period, per doctor, plus current outstanding balance. */
  async report(q: FeeReportQuery) {
    const doctorFilter = q.doctorId ? ' AND doctor_id = ?' : '';
    const extra = q.doctorId ? [q.doctorId] : [];
    const accrued: Array<{ doctor_id: number; source: string; status: string; cnt: number; total: string }> = await AppDataSource.query(
      `SELECT doctor_id, source, status, COUNT(*) AS cnt, COALESCE(SUM(amount),0) AS total FROM doctor_fee_entries WHERE service_date BETWEEN ? AND ?${doctorFilter} GROUP BY doctor_id, source, status`, [q.from, q.to, ...extra]);
    const paid: Array<{ doctor_id: number; cnt: number; total: string }> = await AppDataSource.query(
      `SELECT doctor_id, COUNT(*) AS cnt, COALESCE(SUM(total_amount),0) AS total FROM doctor_fee_payouts WHERE status = 'paid' AND payout_date BETWEEN ? AND ?${doctorFilter} GROUP BY doctor_id`, [q.from, q.to, ...extra]);
    const outstanding: Array<{ doctor_id: number; total: string }> = await AppDataSource.query(
      `SELECT doctor_id, COALESCE(SUM(amount),0) AS total FROM doctor_fee_entries WHERE status = 'due'${doctorFilter} GROUP BY doctor_id`, extra);
    type Row = { doctorId: number; doctorName: string | null; accruedCount: number; accrued: number; dueInPeriod: number; paidInPeriod: number; cancelled: number; payoutCount: number; payoutsInPeriod: number; outstandingNow: number; bySource: Record<string, number> };
    const rows = new Map<number, Row>();
    const row = (doctorId: number) => { let r = rows.get(doctorId); if (!r) { r = { doctorId, doctorName: null, accruedCount: 0, accrued: 0, dueInPeriod: 0, paidInPeriod: 0, cancelled: 0, payoutCount: 0, payoutsInPeriod: 0, outstandingNow: 0, bySource: {} }; rows.set(doctorId, r); } return r; };
    for (const a of accrued) {
      const r = row(Number(a.doctor_id)); const total = toCents(a.total);
      if (a.status === 'cancelled') { r.cancelled += total; continue; }
      r.accruedCount += Number(a.cnt); r.accrued += total; r.bySource[a.source] = (r.bySource[a.source] ?? 0) + total;
      if (a.status === 'due') r.dueInPeriod += total; else r.paidInPeriod += total;
    }
    for (const p of paid) { const r = row(Number(p.doctor_id)); r.payoutCount += Number(p.cnt); r.payoutsInPeriod += toCents(p.total); }
    for (const o of outstanding) { if (rows.has(Number(o.doctor_id)) || q.doctorId) row(Number(o.doctor_id)).outstandingNow = toCents(o.total); }
    const doctors = await doctorNames([...rows.keys()]);
    const toMoney = (c: number) => c / 100;
    const list = [...rows.values()].map((r) => ({ ...r, doctorName: doctors.get(r.doctorId)?.name ?? null, accrued: toMoney(r.accrued), dueInPeriod: toMoney(r.dueInPeriod), paidInPeriod: toMoney(r.paidInPeriod), cancelled: toMoney(r.cancelled), payoutsInPeriod: toMoney(r.payoutsInPeriod), outstandingNow: toMoney(r.outstandingNow), bySource: Object.fromEntries(Object.entries(r.bySource).map(([k, v]) => [k, toMoney(v)])) }))
      .sort((a, b) => (a.doctorName ?? '').localeCompare(b.doctorName ?? ''));
    const sum = (k: 'accrued' | 'dueInPeriod' | 'paidInPeriod' | 'payoutsInPeriod' | 'outstandingNow') => list.reduce((s, r) => s + toCents(r[k]), 0) / 100;
    return { from: q.from, to: q.to, doctors: list, totals: { accrued: sum('accrued'), dueInPeriod: sum('dueInPeriod'), paidInPeriod: sum('paidInPeriod'), payoutsInPeriod: sum('payoutsInPeriod'), outstandingNow: sum('outstandingNow') } };
  },
};
