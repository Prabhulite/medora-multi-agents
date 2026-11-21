import { In, Not, type EntityManager } from 'typeorm';
import { AppDataSource } from '../../config/data-source.js';
import { ChannelBooking, type ChannelBookingStatus } from '../../database/entities/ChannelBooking.js';
import { ChannelBookingTransfer } from '../../database/entities/ChannelBookingTransfer.js';
import { ChannelSession } from '../../database/entities/ChannelSession.js';
import { DoctorFeeEntry } from '../../database/entities/DoctorFeeEntry.js';
import { DoctorLeave } from '../../database/entities/DoctorLeave.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import { nextSequenceNumber } from '../patients/services/number-sequence.service.js';
import { doctorNames, fromCents, normTime, num, patientNames, placeholders, todayIso, toCents } from './channelling.shared.js';
import type { BookingInput, BookingQuery, CancelBookingInput, RefundBookingInput, SessionInput, SessionQuery, SessionUpdate, TransferBookingInput } from './channelling.validators.js';
import { accrueBookingFee, moveBookingFee, releaseBookingFee } from './doctor-payments.service.js';

/** Bookings that hold a number in the session (count towards capacity / duplicate checks). */
const ACTIVE: ChannelBookingStatus[] = ['booked', 'arrived', 'consulted', 'absent'];
const sessionRepo = () => AppDataSource.getRepository(ChannelSession);
const bookingRepo = () => AppDataSource.getRepository(ChannelBooking);

const serializeSession = (s: ChannelSession) => ({ ...s, doctorFee: num(s.doctorFee), hospitalFee: num(s.hospitalFee), totalFee: (toCents(s.doctorFee) + toCents(s.hospitalFee)) / 100 });
const serializeBooking = (b: ChannelBooking) => ({ ...b, doctorFee: num(b.doctorFee), hospitalFee: num(b.hospitalFee), totalFee: num(b.totalFee), refundAmount: num(b.refundAmount) });

async function lockSession(manager: EntityManager, id: number) {
  const session = await manager.getRepository(ChannelSession).createQueryBuilder('s').setLock('pessimistic_write').where('s.id = :id', { id }).getOne();
  if (!session) throw new NotFoundError('Channel session not found');
  return session;
}
async function lockBooking(manager: EntityManager, id: number) {
  const booking = await manager.getRepository(ChannelBooking).createQueryBuilder('b').setLock('pessimistic_write').where('b.id = :id', { id }).getOne();
  if (!booking) throw new NotFoundError('Booking not found');
  return booking;
}
async function activeCount(manager: EntityManager, sessionId: number) {
  return manager.getRepository(ChannelBooking).count({ where: { sessionId, status: In(ACTIVE) } });
}
async function assertDoctorAvailable(manager: EntityManager, doctorId: number, date: string) {
  const doctors: Array<{ id: number; is_active: number }> = await manager.query('SELECT id, is_active FROM doctor_master WHERE id = ?', [doctorId]);
  if (!doctors.length) throw new NotFoundError('Doctor not found');
  if (!Number(doctors[0].is_active)) throw new ConflictError('Doctor is inactive');
  const leave = await manager.getRepository(DoctorLeave).createQueryBuilder('l')
    .where('l.doctor_id = :doctorId', { doctorId }).andWhere("l.status <> 'cancelled'")
    .andWhere('l.leave_from <= :date', { date }).andWhere('l.leave_to >= :date', { date }).getOne();
  if (leave) throw new ConflictError(`Doctor is on leave from ${leave.leaveFrom} to ${leave.leaveTo}${leave.reason ? ` (${leave.reason})` : ''}`);
}
function assertBookable(session: ChannelSession) {
  if (session.status === 'cancelled') throw new ConflictError('Session is cancelled');
  if (session.status === 'closed') throw new ConflictError('Session is closed for booking');
}
async function assertCapacityAndUnique(manager: EntityManager, session: ChannelSession, patientId: number) {
  if (await activeCount(manager, session.id) >= session.maxPatients) throw new ConflictError(`Session is full (${session.maxPatients} patients)`);
  const dup = await manager.getRepository(ChannelBooking).findOne({ where: { sessionId: session.id, patientId, status: In(ACTIVE) } });
  if (dup) throw new ConflictError(`Patient is already booked in this session as number ${dup.bookingNumber}`);
}
function isDuplicate(error: unknown) { return (error as { code?: string }).code === 'ER_DUP_ENTRY'; }

async function decorateSessions(sessions: ChannelSession[]) {
  const ids = sessions.map((s) => s.id);
  const counts = new Map<number, Record<string, number>>();
  if (ids.length) {
    const rows: Array<{ session_id: number; status: string; cnt: number }> = await AppDataSource.query(`SELECT session_id, status, COUNT(*) AS cnt FROM channel_bookings WHERE session_id IN (${placeholders(ids.length)}) GROUP BY session_id, status`, ids);
    for (const r of rows) { const c = counts.get(Number(r.session_id)) ?? {}; c[r.status] = Number(r.cnt); counts.set(Number(r.session_id), c); }
  }
  const doctors = await doctorNames(sessions.map((s) => s.doctorId));
  return sessions.map((s) => {
    const c = counts.get(s.id) ?? {};
    const active = ACTIVE.reduce((sum, st) => sum + (c[st] ?? 0), 0);
    return { ...serializeSession(s), doctorName: doctors.get(s.doctorId)?.name ?? null, doctorCode: doctors.get(s.doctorId)?.doctorCode ?? null, bookedCount: active, availableCount: Math.max(0, s.maxPatients - active), statusCounts: c };
  });
}
async function decorateBookings(bookings: ChannelBooking[]) {
  const sessionIds = [...new Set(bookings.map((b) => b.sessionId))];
  const sessions = sessionIds.length ? await sessionRepo().findBy({ id: In(sessionIds) }) : [];
  const sessionMap = new Map(sessions.map((s) => [s.id, s]));
  const [doctors, patients] = await Promise.all([doctorNames(sessions.map((s) => s.doctorId)), patientNames(bookings.map((b) => b.patientId))]);
  return bookings.map((b) => {
    const s = sessionMap.get(b.sessionId);
    const p = patients.get(b.patientId);
    return { ...serializeBooking(b), patientName: p?.name ?? null, patientMrd: p?.mrdNumber ?? null, session: s ? { id: s.id, sessionCode: s.sessionCode, sessionDate: s.sessionDate, startTime: s.startTime, room: s.room, status: s.status, doctorId: s.doctorId, doctorName: doctors.get(s.doctorId)?.name ?? null } : null };
  });
}

export const channellingService = {
  async doctors() {
    const rows: Array<{ id: number; name: string; doctor_code: string; consultation_room: string | null }> = await AppDataSource.query('SELECT id, name, doctor_code, consultation_room FROM doctor_master WHERE is_active = 1 ORDER BY name LIMIT 500');
    return rows.map((r) => ({ id: Number(r.id), name: r.name, doctorCode: r.doctor_code, consultationRoom: r.consultation_room }));
  },

  async listSessions(q: SessionQuery) {
    const qb = sessionRepo().createQueryBuilder('s').orderBy('s.session_date', 'DESC').addOrderBy('s.start_time', 'ASC').take(500);
    if (q.from) qb.andWhere('s.session_date >= :from', { from: q.from });
    if (q.to) qb.andWhere('s.session_date <= :to', { to: q.to });
    if (q.doctorId) qb.andWhere('s.doctor_id = :doctorId', { doctorId: q.doctorId });
    if (q.status) qb.andWhere('s.status = :status', { status: q.status });
    if (q.search) qb.andWhere('(s.session_code LIKE :search OR s.room LIKE :search OR s.doctor_id IN (SELECT d.id FROM doctor_master d WHERE d.name LIKE :search))', { search: `%${q.search}%` });
    return decorateSessions(await qb.getMany());
  },

  async getSession(id: number) {
    const session = await sessionRepo().findOneBy({ id });
    if (!session) throw new NotFoundError('Channel session not found');
    const [decorated] = await decorateSessions([session]);
    const bookings = await decorateBookings(await bookingRepo().find({ where: { sessionId: id }, order: { bookingNumber: 'ASC' } }));
    return { ...decorated, bookings };
  },

  async createSession(input: SessionInput, userId: number) {
    const id = await AppDataSource.transaction(async (manager) => {
      await assertDoctorAvailable(manager, input.doctorId, input.sessionDate);
      const startTime = normTime(input.startTime);
      const clash = await manager.getRepository(ChannelSession).findOneBy({ doctorId: input.doctorId, sessionDate: input.sessionDate, startTime });
      if (clash) throw new ConflictError(`Doctor already has session ${clash.sessionCode} at this date and time`);
      const sessionCode = await nextSequenceNumber(manager, 'CHANNEL_SESSION', 'CHS');
      const repo = manager.getRepository(ChannelSession);
      try {
        const saved = await repo.save(repo.create({
          sessionCode, doctorId: input.doctorId, sessionDate: input.sessionDate, startTime, endTime: input.endTime ? normTime(input.endTime) : null, room: input.room || null,
          maxPatients: input.maxPatients, doctorFee: input.doctorFee.toFixed(2), hospitalFee: input.hospitalFee.toFixed(2), status: 'scheduled', lastBookingNumber: 0, notes: input.notes || null, createdByUserId: userId,
        }));
        return saved.id;
      } catch (error) { if (isDuplicate(error)) throw new ConflictError('Doctor already has a session at this date and time'); throw error; }
    });
    return this.getSession(id);
  },

  async updateSession(id: number, input: SessionUpdate) {
    await AppDataSource.transaction(async (manager) => {
      const session = await lockSession(manager, id);
      if (session.status === 'cancelled' || session.status === 'closed') throw new ConflictError(`A ${session.status} session cannot be edited`);
      const sessionDate = input.sessionDate ?? session.sessionDate;
      const startTime = input.startTime ? normTime(input.startTime) : session.startTime;
      const endTime = input.endTime === undefined ? session.endTime : input.endTime ? normTime(input.endTime) : null;
      if (endTime && endTime <= startTime) throw new ValidationError('End time must be after start time');
      const dateChanged = sessionDate !== session.sessionDate;
      if (dateChanged) await assertDoctorAvailable(manager, session.doctorId, sessionDate);
      if (input.maxPatients !== undefined) {
        const active = await activeCount(manager, id);
        if (input.maxPatients < active) throw new ConflictError(`Session already has ${active} active bookings`);
        session.maxPatients = input.maxPatients;
      }
      if (sessionDate !== session.sessionDate || startTime !== session.startTime) {
        const clash = await manager.getRepository(ChannelSession).findOneBy({ doctorId: session.doctorId, sessionDate, startTime, id: Not(id) });
        if (clash) throw new ConflictError(`Doctor already has session ${clash.sessionCode} at this date and time`);
      }
      Object.assign(session, { sessionDate, startTime, endTime });
      if (input.room !== undefined) session.room = input.room || null;
      if (input.notes !== undefined) session.notes = input.notes || null;
      if (input.doctorFee !== undefined) session.doctorFee = input.doctorFee.toFixed(2);
      if (input.hospitalFee !== undefined) session.hospitalFee = input.hospitalFee.toFixed(2);
      await manager.getRepository(ChannelSession).save(session);
      if (dateChanged) await manager.getRepository(DoctorFeeEntry).createQueryBuilder().update().set({ serviceDate: sessionDate })
        .where("status = 'due' AND booking_id IN (SELECT b.id FROM channel_bookings b WHERE b.session_id = :id)", { id }).execute();
    });
    return this.getSession(id);
  },

  async setSessionStatus(id: number, status: 'scheduled' | 'open' | 'closed') {
    await AppDataSource.transaction(async (manager) => {
      const session = await lockSession(manager, id);
      if (session.status === 'cancelled') throw new ConflictError('Cancelled sessions cannot be reopened');
      if (session.status === status) throw new ConflictError(`Session is already ${status}`);
      if (status === 'scheduled' && session.status === 'closed') throw new ConflictError('A closed session can only be reopened as open');
      session.status = status;
      await manager.getRepository(ChannelSession).save(session);
    });
    return this.getSession(id);
  },

  /** Cancels a session and every active booking in it; paid bookings are flagged refund-due. */
  async cancelSession(id: number, reason: string, userId: number) {
    const affected = await AppDataSource.transaction(async (manager) => {
      const session = await lockSession(manager, id);
      if (session.status === 'cancelled') throw new ConflictError('Session is already cancelled');
      const bookings = await manager.getRepository(ChannelBooking).createQueryBuilder('b').setLock('pessimistic_write').where('b.session_id = :id', { id }).getMany();
      if (bookings.some((b) => b.status === 'consulted')) throw new ConflictError('Patients have already been consulted in this session; close it instead');
      const now = new Date();
      let count = 0;
      for (const b of bookings.filter((x) => ACTIVE.includes(x.status))) {
        await releaseBookingFee(manager, b.id, `Session cancelled: ${reason}`, userId);
        Object.assign(b, { status: 'cancelled', cancelReason: `Session cancelled: ${reason}`.slice(0, 500), cancelledByUserId: userId, cancelledAt: now, refundDue: b.paymentStatus === 'paid' });
        await manager.getRepository(ChannelBooking).save(b);
        count += 1;
      }
      Object.assign(session, { status: 'cancelled', cancelReason: reason, cancelledByUserId: userId, cancelledAt: now });
      await manager.getRepository(ChannelSession).save(session);
      return count;
    });
    return { ...(await this.getSession(id)), cancelledBookings: affected };
  },

  async listBookings(q: BookingQuery) {
    const qb = bookingRepo().createQueryBuilder('b').innerJoin(ChannelSession, 's', 's.id = b.session_id').orderBy('s.session_date', 'DESC').addOrderBy('b.session_id', 'DESC').addOrderBy('b.booking_number', 'ASC').limit(500);
    if (q.sessionId) qb.andWhere('b.session_id = :sessionId', { sessionId: q.sessionId });
    if (q.patientId) qb.andWhere('b.patient_id = :patientId', { patientId: q.patientId });
    if (q.doctorId) qb.andWhere('s.doctor_id = :doctorId', { doctorId: q.doctorId });
    if (q.status) qb.andWhere('b.status = :status', { status: q.status });
    if (q.paymentStatus) qb.andWhere('b.payment_status = :paymentStatus', { paymentStatus: q.paymentStatus });
    if (q.refundDue) qb.andWhere('b.refund_due = :refundDue', { refundDue: q.refundDue === 'true' ? 1 : 0 });
    if (q.from) qb.andWhere('s.session_date >= :from', { from: q.from });
    if (q.to) qb.andWhere('s.session_date <= :to', { to: q.to });
    if (q.search) qb.andWhere('(b.booking_ref LIKE :search OR b.agent_name LIKE :search OR b.agent_ref LIKE :search OR b.patient_id IN (SELECT p.id FROM patients p WHERE p.first_name LIKE :search OR p.last_name LIKE :search OR p.mrd_number LIKE :search))', { search: `%${q.search}%` });
    return decorateBookings(await qb.getMany());
  },

  async getBooking(id: number) {
    const booking = await bookingRepo().findOneBy({ id });
    if (!booking) throw new NotFoundError('Booking not found');
    const [decorated] = await decorateBookings([booking]);
    const transfers = await AppDataSource.getRepository(ChannelBookingTransfer).find({ where: { bookingId: id }, order: { id: 'ASC' } });
    const sessions = transfers.length ? await sessionRepo().findBy({ id: In(transfers.flatMap((t) => [t.fromSessionId, t.toSessionId])) }) : [];
    const codes = new Map(sessions.map((s) => [s.id, `${s.sessionCode} (${s.sessionDate} ${s.startTime.slice(0, 5)})`]));
    const fee = await AppDataSource.getRepository(DoctorFeeEntry).findOneBy({ bookingId: id });
    return { ...decorated, transfers: transfers.map((t) => ({ ...t, fromSession: codes.get(t.fromSessionId) ?? null, toSession: codes.get(t.toSessionId) ?? null })), doctorFeeEntry: fee ? { id: fee.id, status: fee.status, amount: num(fee.amount), payoutId: fee.payoutId } : null };
  },

  async createBooking(input: BookingInput, userId: number) {
    const id = await AppDataSource.transaction(async (manager) => {
      const session = await lockSession(manager, input.sessionId);
      assertBookable(session);
      const patients: unknown[] = await manager.query('SELECT id FROM patients WHERE id = ?', [input.patientId]);
      if (!patients.length) throw new NotFoundError('Patient not found');
      await assertCapacityAndUnique(manager, session, input.patientId);
      session.lastBookingNumber += 1;
      await manager.getRepository(ChannelSession).save(session);
      const bookingRef = await nextSequenceNumber(manager, 'CHANNEL_BOOKING', 'CHB');
      const paid = input.paymentStatus === 'paid';
      const repo = manager.getRepository(ChannelBooking);
      const booking = await repo.save(repo.create({
        bookingRef, sessionId: session.id, bookingNumber: session.lastBookingNumber, patientId: input.patientId, source: input.source,
        agentName: input.source === 'agent' ? input.agentName || null : null, agentRef: input.source === 'agent' ? input.agentRef || null : null,
        doctorFee: session.doctorFee, hospitalFee: session.hospitalFee, totalFee: fromCents(toCents(session.doctorFee) + toCents(session.hospitalFee)),
        paymentStatus: input.paymentStatus, paymentMethod: paid ? input.paymentMethod ?? null : null, paidAt: paid ? new Date() : null, paidByUserId: paid ? userId : null,
        status: 'booked', refundDue: false, refundAmount: '0.00', notes: input.notes || null, createdByUserId: userId,
      }));
      if (paid) await accrueBookingFee(manager, booking, session, userId);
      return booking.id;
    });
    return this.getBooking(id);
  },

  async markBooking(id: number, status: 'arrived' | 'absent' | 'consulted') {
    const allowed: Record<typeof status, ChannelBookingStatus[]> = { arrived: ['booked', 'absent'], absent: ['booked', 'arrived'], consulted: ['booked', 'arrived'] };
    await AppDataSource.transaction(async (manager) => {
      const booking = await lockBooking(manager, id);
      const session = await manager.getRepository(ChannelSession).findOneByOrFail({ id: booking.sessionId });
      if (session.status === 'cancelled') throw new ConflictError('Session is cancelled');
      if (!allowed[status].includes(booking.status)) throw new ConflictError(`Cannot mark a ${booking.status} booking as ${status}`);
      booking.status = status;
      if (status === 'arrived') booking.arrivedAt = new Date();
      if (status === 'consulted') { booking.consultedAt = new Date(); booking.arrivedAt = booking.arrivedAt ?? new Date(); }
      await manager.getRepository(ChannelBooking).save(booking);
    });
    return this.getBooking(id);
  },

  async settleBooking(id: number, paymentMethod: string, userId: number) {
    await AppDataSource.transaction(async (manager) => {
      const booking = await lockBooking(manager, id);
      if (booking.paymentStatus === 'paid') throw new ConflictError('Booking is already paid');
      if (!ACTIVE.includes(booking.status)) throw new ConflictError(`Cannot settle a ${booking.status} booking`);
      Object.assign(booking, { paymentStatus: 'paid', paymentMethod, paidAt: new Date(), paidByUserId: userId });
      await manager.getRepository(ChannelBooking).save(booking);
      const session = await manager.getRepository(ChannelSession).findOneByOrFail({ id: booking.sessionId });
      await accrueBookingFee(manager, booking, session, userId);
    });
    return this.getBooking(id);
  },

  async cancelBooking(id: number, input: CancelBookingInput, userId: number) {
    await AppDataSource.transaction(async (manager) => {
      const booking = await lockBooking(manager, id);
      if (!['booked', 'arrived', 'absent'].includes(booking.status)) throw new ConflictError(`Cannot cancel a ${booking.status} booking`);
      const refund = toCents(input.refundAmount);
      if (refund > 0 && booking.paymentStatus !== 'paid') throw new ValidationError('Only paid bookings can be refunded');
      if (refund > toCents(booking.totalFee)) throw new ValidationError('Refund cannot exceed the amount paid');
      await releaseBookingFee(manager, booking.id, `Booking cancelled: ${input.reason}`, userId);
      const now = new Date();
      Object.assign(booking, { status: refund > 0 ? 'refunded' : 'cancelled', cancelReason: input.reason, cancelledByUserId: userId, cancelledAt: now, refundDue: false });
      if (refund > 0) Object.assign(booking, { refundAmount: fromCents(refund), refundMethod: input.refundMethod ?? null, refundedAt: now, refundedByUserId: userId });
      await manager.getRepository(ChannelBooking).save(booking);
    });
    return this.getBooking(id);
  },

  /** Pays out a refund flagged by session cancellation. */
  async refundBooking(id: number, input: RefundBookingInput, userId: number) {
    await AppDataSource.transaction(async (manager) => {
      const booking = await lockBooking(manager, id);
      if (booking.status !== 'cancelled' || !booking.refundDue) throw new ConflictError('Booking has no refund due');
      if (toCents(input.refundAmount) > toCents(booking.totalFee)) throw new ValidationError('Refund cannot exceed the amount paid');
      Object.assign(booking, { status: 'refunded', refundDue: false, refundAmount: input.refundAmount.toFixed(2), refundMethod: input.refundMethod, refundedAt: new Date(), refundedByUserId: userId });
      await manager.getRepository(ChannelBooking).save(booking);
    });
    return this.getBooking(id);
  },

  async transferBooking(id: number, input: TransferBookingInput, userId: number) {
    await AppDataSource.transaction(async (manager) => {
      const current = await manager.getRepository(ChannelBooking).findOneBy({ id });
      if (!current) throw new NotFoundError('Booking not found');
      if (current.sessionId === input.targetSessionId) throw new ValidationError('Booking is already in that session');
      // Lock both sessions in id order to avoid deadlocks, then the booking.
      const [firstId, secondId] = [current.sessionId, input.targetSessionId].sort((a, b) => a - b);
      const first = await lockSession(manager, firstId);
      const second = await lockSession(manager, secondId);
      const target = first.id === input.targetSessionId ? first : second;
      const source = first.id === input.targetSessionId ? second : first;
      const booking = await lockBooking(manager, id);
      if (booking.sessionId !== source.id) throw new ConflictError('Booking changed while transferring; retry');
      if (!['booked', 'absent'].includes(booking.status)) throw new ConflictError(`Cannot transfer a ${booking.status} booking`);
      if (target.doctorId !== source.doctorId) throw new ValidationError('Bookings can only be transferred to another session of the same doctor');
      assertBookable(target);
      await assertCapacityAndUnique(manager, target, booking.patientId);
      target.lastBookingNumber += 1;
      await manager.getRepository(ChannelSession).save(target);
      await manager.getRepository(ChannelBookingTransfer).save(manager.getRepository(ChannelBookingTransfer).create({ bookingId: booking.id, fromSessionId: source.id, fromBookingNumber: booking.bookingNumber, toSessionId: target.id, toBookingNumber: target.lastBookingNumber, reason: input.reason || null, transferredByUserId: userId }));
      Object.assign(booking, { sessionId: target.id, bookingNumber: target.lastBookingNumber, status: 'booked', arrivedAt: null });
      await manager.getRepository(ChannelBooking).save(booking);
      await moveBookingFee(manager, booking, target);
    });
    return this.getBooking(id);
  },

  /** Daily channelling summary by session date: bookings, collections and doctor vs hospital share. */
  async dailySummary(date = todayIso(), doctorId?: number) {
    const sessions = await sessionRepo().find({ where: doctorId ? { sessionDate: date, doctorId } : { sessionDate: date }, order: { startTime: 'ASC' } });
    const decorated = await decorateSessions(sessions);
    const ids = sessions.map((s) => s.id);
    type Agg = { session_id: number; status: string; payment_status: string; cnt: number; doctor: string; hospital: string; total: string; refunded: string };
    const rows: Agg[] = ids.length ? await AppDataSource.query(`SELECT session_id, status, payment_status, COUNT(*) AS cnt, COALESCE(SUM(doctor_fee),0) AS doctor, COALESCE(SUM(hospital_fee),0) AS hospital, COALESCE(SUM(total_fee),0) AS total, COALESCE(SUM(refund_amount),0) AS refunded FROM channel_bookings WHERE session_id IN (${placeholders(ids.length)}) GROUP BY session_id, status, payment_status`, ids) : [];
    const blank = () => ({ bookings: 0, cancelled: 0, absent: 0, consulted: 0, paidCount: 0, unpaidCount: 0, creditCount: 0, collected: 0, refunded: 0, net: 0, doctorShare: 0, hospitalShare: 0, outstanding: 0, refundDueCount: 0 });
    const per = new Map<number, ReturnType<typeof blank>>();
    for (const r of rows) {
      const a = per.get(Number(r.session_id)) ?? blank(); per.set(Number(r.session_id), a);
      const cnt = Number(r.cnt); const active = ACTIVE.includes(r.status as ChannelBookingStatus);
      a.bookings += cnt;
      if (r.status === 'cancelled' || r.status === 'refunded') a.cancelled += cnt;
      if (r.status === 'absent') a.absent += cnt;
      if (r.status === 'consulted') a.consulted += cnt;
      if (r.payment_status === 'paid') { a.paidCount += cnt; a.collected += toCents(r.total); }
      if (r.status === 'refunded') a.refunded += toCents(r.refunded);
      if (active && r.payment_status === 'paid') { a.doctorShare += toCents(r.doctor); a.hospitalShare += toCents(r.hospital); }
      if (active && r.payment_status !== 'paid') { a.outstanding += toCents(r.total); if (r.payment_status === 'unpaid') a.unpaidCount += cnt; else a.creditCount += cnt; }
    }
    const refundDue: Array<{ session_id: number; cnt: number }> = ids.length ? await AppDataSource.query(`SELECT session_id, COUNT(*) AS cnt FROM channel_bookings WHERE refund_due = 1 AND session_id IN (${placeholders(ids.length)}) GROUP BY session_id`, ids) : [];
    for (const r of refundDue) { const a = per.get(Number(r.session_id)); if (a) a.refundDueCount = Number(r.cnt); }
    const money = (a: ReturnType<typeof blank>) => ({ ...a, net: (a.collected - a.refunded) / 100, collected: a.collected / 100, refunded: a.refunded / 100, doctorShare: a.doctorShare / 100, hospitalShare: a.hospitalShare / 100, outstanding: a.outstanding / 100 });
    const totals = blank();
    for (const a of per.values()) for (const k of Object.keys(totals) as Array<keyof typeof totals>) totals[k] += a[k];
    return { date, sessions: decorated.map((s) => ({ ...s, summary: money(per.get(s.id) ?? blank()) })), totals: money(totals) };
  },
};
