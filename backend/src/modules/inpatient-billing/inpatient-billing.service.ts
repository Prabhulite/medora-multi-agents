import { In, IsNull, Not, type EntityManager } from 'typeorm';
import { AppDataSource } from '../../config/data-source.js';
import { ChargeMaster, Invoice, InvoiceItem, Payment } from '../../database/entities/index.js';
import { InpatientAdvance } from '../../database/entities/InpatientAdvance.js';
import { InpatientBillingAccount } from '../../database/entities/InpatientBillingAccount.js';
import { InpatientCharge } from '../../database/entities/InpatientCharge.js';
import { InpatientRoomTariff } from '../../database/entities/InpatientRoomTariff.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import { nextSequenceNumber } from '../patients/services/number-sequence.service.js';
import { addDays, admissionRow, assertInvoiceAmount, assertOpen, cancelCharge, cents, fromCents, lineAmountCents, lockAccount, today, type AdmissionRow } from './inpatient-billing.shared.js';
import type { AdmissionListInput, AdvanceInput, ChargeInput, FinalizeInput, TariffInput, TariffUpdate } from './inpatient-billing.validators.js';

const CATEGORIES = ['room', 'service', 'professional', 'pharmacy', 'other'] as const;
const CATEGORY_LABEL: Record<string, string> = { room: 'Room', service: 'Service', professional: 'Professional fee', pharmacy: 'Pharmacy', other: 'Other' };
const MAX_STAY_DAYS = 3660;
const like = (search: string) => `%${search.replace(/[%_\\]/g, '\\$&')}%`;
const tariffView = (row: Record<string, unknown>) => ({ ...row, id: Number(row.id), wardId: Number(row.wardId), bedId: row.bedId == null ? null : Number(row.bedId), dailyRate: Number(row.dailyRate), isActive: Boolean(Number(row.isActive)) });

interface AccrualResult { from: string | null; to: string | null; created: number; cancelled: number; unchanged: number; waived: number; missingTariffDays: string[] }

/**
 * Posts/refreshes accrued room charges for an admission. One charge line per calendar day of stay (admission day up to
 * the day before discharge, minimum one day; for patients still in hospital up to and including today). The bed for a
 * day is the bed held at the end of that day per bed_transfers. Rate: active bed-specific tariff, else ward tariff, with
 * the latest effective_from on or before the day. Idempotent: each day owns the unique accrual_key ROOM:<admission>:<day>.
 * A room line cancelled manually keeps its key and is treated as waived (never re-posted).
 */
async function accrueRoomCharges(manager: EntityManager, account: InpatientBillingAccount, adm: AdmissionRow, userId: number | null): Promise<AccrualResult> {
  const result: AccrualResult = { from: null, to: null, created: 0, cancelled: 0, unchanged: 0, waived: 0, missingTariffDays: [] };
  const now = await today(manager);
  const start = adm.admittedOn;
  const end = adm.dischargedOn ? (adm.dischargedOn > start ? addDays(adm.dischargedOn, -1) : start) : now;
  const days: string[] = [];
  for (let day = start; day <= end; day = addDays(day, 1)) {
    days.push(day);
    if (days.length > MAX_STAY_DAYS) throw new ValidationError('Stay is too long to accrue room charges');
  }
  if (days.length) { result.from = start; result.to = end; }
  const transfers: Array<{ fromBedId: number; toBedId: number; day: string }> = (await manager.query(
    "SELECT from_bed_id AS fromBedId, to_bed_id AS toBedId, DATE_FORMAT(transferred_at, '%Y-%m-%d') AS day FROM bed_transfers WHERE admission_id = ? ORDER BY transferred_at ASC, id ASC", [adm.id],
  )).map((t: Record<string, unknown>) => ({ fromBedId: Number(t.fromBedId), toBedId: Number(t.toBedId), day: String(t.day) }));
  const initialBed = transfers.length ? transfers[0].fromBedId : adm.bedId;
  const bedFor = (day: string) => transfers.reduce((bed, t) => (t.day <= day ? t.toBedId : bed), initialBed);
  const bedIds = [...new Set([initialBed, adm.bedId, ...transfers.map((t) => t.toBedId)])];
  const beds = new Map<number, { number: string; wardId: number; wardName: string }>();
  for (const b of await manager.query(`SELECT b.id, b.number, b.ward_id AS wardId, w.name AS wardName FROM beds b JOIN wards w ON w.id = b.ward_id WHERE b.id IN (${bedIds.map(() => '?').join(',')})`, bedIds)) {
    beds.set(Number(b.id), { number: String(b.number), wardId: Number(b.wardId), wardName: String(b.wardName) });
  }
  const wardIds = [...new Set([...beds.values()].map((b) => b.wardId))];
  const tariffs: Array<{ wardId: number; bedId: number | null; rate: string; effectiveFrom: string }> = wardIds.length ? (await manager.query(
    `SELECT ward_id AS wardId, bed_id AS bedId, daily_rate AS rate, DATE_FORMAT(effective_from, '%Y-%m-%d') AS effectiveFrom FROM inpatient_room_tariffs WHERE is_active = 1 AND ward_id IN (${wardIds.map(() => '?').join(',')}) ORDER BY effective_from DESC, id DESC`, wardIds,
  )).map((t: Record<string, unknown>) => ({ wardId: Number(t.wardId), bedId: t.bedId == null ? null : Number(t.bedId), rate: String(t.rate), effectiveFrom: String(t.effectiveFrom) })) : [];
  const rateFor = (bedId: number, wardId: number, day: string) =>
    tariffs.find((t) => t.wardId === wardId && t.bedId === bedId && t.effectiveFrom <= day)
    ?? tariffs.find((t) => t.wardId === wardId && t.bedId === null && t.effectiveFrom <= day);

  const repo = manager.getRepository(InpatientCharge);
  const existing = await repo.find({ where: { accountId: account.id, category: 'room', accrualKey: Not(IsNull()) } });
  const byKey = new Map(existing.map((c) => [c.accrualKey!, c]));
  const wanted = new Set<string>();
  for (const day of days) {
    const key = `ROOM:${adm.id}:${day}`;
    wanted.add(key);
    const current = byKey.get(key);
    if (current?.status === 'cancelled') { result.waived += 1; continue; }
    const bedId = bedFor(day);
    const bed = beds.get(bedId);
    const tariff = bed ? rateFor(bedId, bed.wardId, day) : undefined;
    if (!bed || !tariff) {
      result.missingTariffDays.push(day);
      if (current) { await repo.save(cancelCharge(current, 'Recalculated: no room tariff applies to this day', userId)); result.cancelled += 1; }
      continue;
    }
    if (current) {
      if (current.bedId === bedId && cents(current.unitPrice) === cents(tariff.rate)) { result.unchanged += 1; continue; }
      await repo.save(cancelCharge(current, 'Recalculated: bed or room tariff changed', userId));
      result.cancelled += 1;
    }
    await repo.save(repo.create({
      accountId: account.id, admissionId: adm.id, category: 'room', chargeDate: day, description: `Room charge - ${bed.wardName} / Bed ${bed.number}`,
      chargeMasterId: null, doctorId: null, wardId: bed.wardId, bedId, allocationId: null, quantity: '1.00', unitPrice: fromCents(cents(tariff.rate)),
      amount: fromCents(cents(tariff.rate)), status: 'active', accrualKey: key, createdByUserId: userId,
    }));
    result.created += 1;
  }
  for (const charge of existing) {
    if (charge.status === 'active' && !wanted.has(charge.accrualKey!)) {
      await repo.save(cancelCharge(charge, 'Recalculated: day is outside the billable stay', userId));
      result.cancelled += 1;
    }
  }
  return result;
}

async function loadBill(manager: EntityManager, admissionId: number) {
  const admission = await admissionRow(manager, admissionId);
  const account = await manager.getRepository(InpatientBillingAccount).findOne({ where: { admissionId } });
  const lines = account ? (await manager.query(
    `SELECT c.id, c.category, DATE_FORMAT(c.charge_date, '%Y-%m-%d') AS chargeDate, c.description, c.charge_master_id AS chargeMasterId, c.doctor_id AS doctorId,
       d.name AS doctorName, c.allocation_id AS allocationId, c.quantity, c.unit_price AS unitPrice, c.amount, c.status, c.cancel_reason AS cancelReason,
       c.cancelled_at AS cancelledAt, cu.full_name AS cancelledByName, c.created_at AS createdAt, u.full_name AS createdByName
     FROM inpatient_charges c LEFT JOIN doctor_master d ON d.id = c.doctor_id LEFT JOIN users u ON u.id = c.created_by_user_id LEFT JOIN users cu ON cu.id = c.cancelled_by_user_id
     WHERE c.account_id = ? ORDER BY c.charge_date ASC, c.id ASC`, [account.id],
  )).map((r: Record<string, unknown>) => ({ ...r, id: Number(r.id), quantity: Number(r.quantity), unitPrice: Number(r.unitPrice), amount: Number(r.amount), chargeMasterId: r.chargeMasterId == null ? null : Number(r.chargeMasterId), doctorId: r.doctorId == null ? null : Number(r.doctorId), allocationId: r.allocationId == null ? null : Number(r.allocationId) })) : [];
  const advances = account ? (await manager.query(
    `SELECT a.id, a.receipt_number AS receiptNumber, a.amount, a.method, a.reference, a.status, a.received_at AS receivedAt, u.full_name AS receivedByName,
       a.applied_payment_id AS appliedPaymentId, a.applied_amount AS appliedAmount, a.cancel_reason AS cancelReason, a.cancelled_at AS cancelledAt
     FROM inpatient_advances a LEFT JOIN users u ON u.id = a.received_by_user_id WHERE a.account_id = ? ORDER BY a.received_at ASC, a.id ASC`, [account.id],
  )).map((r: Record<string, unknown>) => ({ ...r, id: Number(r.id), amount: Number(r.amount), appliedAmount: Number(r.appliedAmount), appliedPaymentId: r.appliedPaymentId == null ? null : Number(r.appliedPaymentId) })) : [];
  const byCategory = CATEGORIES.map((category) => {
    const active = lines.filter((l: { category: string; status: string }) => l.category === category && l.status === 'active');
    return { category, label: CATEGORY_LABEL[category], lines: active.length, amount: Number(fromCents(active.reduce((s: number, l: { amount: number }) => s + cents(l.amount), 0))) };
  });
  const grossCents = byCategory.reduce((s, c) => s + cents(c.amount), 0);
  const advanceCents = advances.filter((a: { status: string }) => a.status === 'active').reduce((s: number, a: { amount: number }) => s + cents(a.amount), 0);
  const discountCents = account ? cents(account.discount) : 0;
  const taxCents = account ? cents(account.tax) : 0;
  const netCents = Math.max(0, grossCents - discountCents + taxCents);
  let invoice = null;
  if (account?.invoiceId) {
    const row = await manager.getRepository(Invoice).findOne({ where: { id: account.invoiceId } });
    if (row) invoice = { id: row.id, invoiceNumber: row.invoiceNumber, status: row.status, subtotal: Number(row.subtotal), discount: Number(row.discount), tax: Number(row.tax), total: Number(row.total), paidAmount: Number(row.paidAmount), balanceAmount: Number(row.balanceAmount), createdAt: row.createdAt };
  }
  const appliedCents = advances.reduce((s: number, a: { appliedAmount: number }) => s + cents(a.appliedAmount), 0);
  return {
    admission,
    account: account ? { id: account.id, status: account.status, invoiceId: account.invoiceId, finalizedAt: account.finalizedAt, discount: Number(account.discount), tax: Number(account.tax) } : { id: null, status: 'open' as const, invoiceId: null, finalizedAt: null, discount: 0, tax: 0 },
    lines, advances, byCategory, invoice,
    totals: {
      gross: Number(fromCents(grossCents)), discount: Number(fromCents(discountCents)), tax: Number(fromCents(taxCents)), net: Number(fromCents(netCents)),
      advances: Number(fromCents(advanceCents)), balanceDue: Number(fromCents(netCents - advanceCents)),
      advancesApplied: Number(fromCents(appliedCents)), advanceRefundDue: account?.status === 'finalized' ? Number(fromCents(Math.max(0, advanceCents - appliedCents))) : 0,
    },
  };
}

export const inpatientBillingService = {
  async admissions(filters: AdmissionListInput) {
    const where: string[] = [];
    const params: unknown[] = [];
    if (filters.status === 'active') where.push("a.status IN ('admitted','transferred')");
    else if (filters.status !== 'all') { where.push('a.status = ?'); params.push(filters.status); }
    if (filters.billing === 'finalized') where.push("acc.status = 'finalized'");
    if (filters.billing === 'open') where.push("(acc.status IS NULL OR acc.status = 'open')");
    if (filters.search) { where.push('(a.admission_number LIKE ? OR p.mrd_number LIKE ? OR CONCAT_WS(\' \', p.first_name, p.middle_name, p.last_name) LIKE ?)'); params.push(like(filters.search), like(filters.search), like(filters.search)); }
    const rows = await AppDataSource.query(
      `SELECT a.id, a.admission_number AS admissionNumber, a.patient_id AS patientId, a.status, a.admitted_at AS admittedAt, a.discharged_at AS dischargedAt,
         p.mrd_number AS mrdNumber, CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name) AS patientName, w.id AS wardId, w.name AS wardName, b.number AS bedNumber,
         COALESCE(acc.status, 'open') AS billingStatus, acc.invoice_id AS invoiceId
       FROM admissions a JOIN patients p ON p.id = a.patient_id JOIN beds b ON b.id = a.bed_id JOIN wards w ON w.id = b.ward_id
       LEFT JOIN inpatient_billing_accounts acc ON acc.admission_id = a.id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY a.admitted_at DESC, a.id DESC LIMIT 200`, params);
    return rows.map((r: Record<string, unknown>) => ({ ...r, id: Number(r.id), patientId: Number(r.patientId), wardId: Number(r.wardId), invoiceId: r.invoiceId == null ? null : Number(r.invoiceId) }));
  },
  async wards() {
    const wards = await AppDataSource.query('SELECT id, code, name, ward_type AS wardType FROM wards WHERE is_active = 1 ORDER BY name ASC');
    const beds = await AppDataSource.query('SELECT id, ward_id AS wardId, number FROM beds WHERE is_active = 1 ORDER BY number ASC');
    return wards.map((w: Record<string, unknown>) => ({ ...w, id: Number(w.id), beds: beds.filter((b: Record<string, unknown>) => Number(b.wardId) === Number(w.id)).map((b: Record<string, unknown>) => ({ id: Number(b.id), number: b.number })) }));
  },
  async chargeItems(search: string) {
    const rows = await AppDataSource.query('SELECT id, code, name, category, unit_price AS unitPrice FROM charge_master WHERE is_active = 1 AND (name LIKE ? OR code LIKE ? OR category LIKE ?) ORDER BY category ASC, name ASC LIMIT 50', [like(search), like(search), like(search)]);
    return rows.map((r: Record<string, unknown>) => ({ ...r, id: Number(r.id), unitPrice: Number(r.unitPrice) }));
  },
  async doctors(search: string) {
    const rows = await AppDataSource.query('SELECT id, doctor_code AS doctorCode, name FROM doctor_master WHERE is_active = 1 AND (name LIKE ? OR doctor_code LIKE ?) ORDER BY name ASC LIMIT 50', [like(search), like(search)]);
    return rows.map((r: Record<string, unknown>) => ({ ...r, id: Number(r.id) }));
  },

  async tariffs(filters: { wardId?: number; includeInactive?: string }) {
    const where = [filters.includeInactive === 'true' ? '1 = 1' : 't.is_active = 1'];
    const params: unknown[] = [];
    if (filters.wardId) { where.push('t.ward_id = ?'); params.push(filters.wardId); }
    const rows = await AppDataSource.query(
      `SELECT t.id, t.ward_id AS wardId, w.name AS wardName, t.bed_id AS bedId, b.number AS bedNumber, t.daily_rate AS dailyRate,
         DATE_FORMAT(t.effective_from, '%Y-%m-%d') AS effectiveFrom, t.notes, t.is_active AS isActive, t.created_at AS createdAt
       FROM inpatient_room_tariffs t JOIN wards w ON w.id = t.ward_id LEFT JOIN beds b ON b.id = t.bed_id
       WHERE ${where.join(' AND ')} ORDER BY w.name ASC, b.number ASC, t.effective_from DESC LIMIT 500`, params);
    return rows.map(tariffView);
  },
  async createTariff(input: TariffInput, userId: number) {
    const [ward] = await AppDataSource.query('SELECT id FROM wards WHERE id = ?', [input.wardId]);
    if (!ward) throw new ValidationError('Ward not found');
    if (input.bedId) {
      const [bed] = await AppDataSource.query('SELECT ward_id AS wardId FROM beds WHERE id = ?', [input.bedId]);
      if (!bed || Number(bed.wardId) !== input.wardId) throw new ValidationError('Bed does not belong to the selected ward');
    }
    const repo = AppDataSource.getRepository(InpatientRoomTariff);
    if (await repo.exist({ where: { wardId: input.wardId, bedId: input.bedId ?? IsNull(), effectiveFrom: input.effectiveFrom } })) throw new ConflictError('A tariff already exists for this ward/bed and effective date');
    try {
      const saved = await repo.save(repo.create({ wardId: input.wardId, bedId: input.bedId ?? null, dailyRate: input.dailyRate.toFixed(2), effectiveFrom: input.effectiveFrom, notes: input.notes || null, isActive: true, createdByUserId: userId }));
      return (await this.tariffs({ includeInactive: 'true', wardId: input.wardId })).find((t: { id: number }) => t.id === saved.id);
    } catch (error) {
      if ((error as { code?: string }).code === 'ER_DUP_ENTRY' || (error as { driverError?: { code?: string } }).driverError?.code === 'ER_DUP_ENTRY') throw new ConflictError('A tariff already exists for this ward/bed and effective date');
      throw error;
    }
  },
  async updateTariff(id: number, input: TariffUpdate) {
    const repo = AppDataSource.getRepository(InpatientRoomTariff);
    const tariff = await repo.findOneBy({ id });
    if (!tariff) throw new NotFoundError('Room tariff not found');
    if (input.isActive !== undefined) tariff.isActive = input.isActive;
    if (input.notes !== undefined) tariff.notes = input.notes || null;
    await repo.save(tariff);
    return (await this.tariffs({ includeInactive: 'true', wardId: tariff.wardId })).find((t: { id: number }) => t.id === id);
  },

  async bill(admissionId: number) { return loadBill(AppDataSource.manager, admissionId); },

  async accrueRoomCharges(admissionId: number, userId: number) {
    const result = await AppDataSource.transaction(async (manager) => {
      const account = await lockAccount(manager, admissionId);
      assertOpen(account);
      return accrueRoomCharges(manager, account, await admissionRow(manager, admissionId), userId);
    });
    return { accrual: result, bill: await this.bill(admissionId) };
  },

  async addCharge(admissionId: number, input: ChargeInput, userId: number) {
    await AppDataSource.transaction(async (manager) => {
      const account = await lockAccount(manager, admissionId);
      assertOpen(account);
      const adm = await admissionRow(manager, admissionId);
      const now = await today(manager);
      const chargeDate = input.chargeDate ?? now;
      if (chargeDate < adm.admittedOn || chargeDate > now) throw new ValidationError('Charge date must be between the admission date and today');
      let description = input.description || null;
      let unitPrice = input.unitPrice ?? null;
      let chargeMasterId: number | null = null;
      if (input.chargeMasterId) {
        const charge = await manager.getRepository(ChargeMaster).createQueryBuilder('charge').setLock('pessimistic_read').where('charge.id = :id', { id: input.chargeMasterId }).getOne();
        if (!charge || !charge.isActive) throw new ValidationError('Selected charge is invalid or inactive');
        chargeMasterId = charge.id;
        unitPrice = Number(charge.unitPrice);
        description = description ? `${charge.name} - ${description}` : charge.name;
      }
      let doctorId: number | null = null;
      if (input.doctorId) {
        const [doctor] = await manager.query('SELECT id, name FROM doctor_master WHERE id = ?', [input.doctorId]);
        if (!doctor) throw new ValidationError('Doctor not found');
        doctorId = Number(doctor.id);
        if (!description) description = `Professional fee - ${doctor.name}`;
        else if (input.category === 'professional' && !chargeMasterId) description = `${description} - ${doctor.name}`;
      }
      if (unitPrice == null || !description) throw new ValidationError('Description and unit price are required');
      const amount = lineAmountCents(input.quantity, unitPrice);
      const repo = manager.getRepository(InpatientCharge);
      await repo.save(repo.create({
        accountId: account.id, admissionId, category: input.category, chargeDate, description: description.slice(0, 255), chargeMasterId, doctorId,
        wardId: null, bedId: null, allocationId: null, quantity: input.quantity.toFixed(2), unitPrice: unitPrice.toFixed(2), amount: fromCents(amount),
        status: 'active', accrualKey: null, createdByUserId: userId,
      }));
    });
    return this.bill(admissionId);
  },

  async cancelCharge(admissionId: number, chargeId: number, reason: string, userId: number) {
    await AppDataSource.transaction(async (manager) => {
      const account = await lockAccount(manager, admissionId);
      assertOpen(account);
      const repo = manager.getRepository(InpatientCharge);
      const charge = await repo.createQueryBuilder('charge').setLock('pessimistic_write').where('charge.id = :chargeId AND charge.account_id = :accountId', { chargeId, accountId: account.id }).getOne();
      if (!charge) throw new NotFoundError('Charge line not found on this admission');
      if (charge.status !== 'active') throw new ConflictError('Charge line is already cancelled');
      if (charge.category === 'pharmacy') throw new ConflictError('Pharmacy lines are credited by returning the medicine to pharmacy');
      // Room lines keep their accrual key so the day stays waived on later recalculation.
      await repo.save(cancelCharge(charge, reason, userId, charge.category === 'room'));
    });
    return this.bill(admissionId);
  },

  async addAdvance(admissionId: number, input: AdvanceInput, userId: number) {
    await AppDataSource.transaction(async (manager) => {
      const account = await lockAccount(manager, admissionId);
      assertOpen(account);
      const repo = manager.getRepository(InpatientAdvance);
      await repo.save(repo.create({ accountId: account.id, admissionId, receiptNumber: await nextSequenceNumber(manager, 'IPB_ADV', 'IPA', 6), amount: input.amount.toFixed(2), method: input.method, reference: input.reference || null, status: 'active', receivedByUserId: userId, appliedPaymentId: null, appliedAmount: '0.00' }));
    });
    return this.bill(admissionId);
  },

  async cancelAdvance(admissionId: number, advanceId: number, reason: string, userId: number) {
    await AppDataSource.transaction(async (manager) => {
      const account = await lockAccount(manager, admissionId);
      assertOpen(account);
      const repo = manager.getRepository(InpatientAdvance);
      const advance = await repo.createQueryBuilder('advance').setLock('pessimistic_write').where('advance.id = :advanceId AND advance.account_id = :accountId', { advanceId, accountId: account.id }).getOne();
      if (!advance) throw new NotFoundError('Advance not found on this admission');
      if (advance.status !== 'active') throw new ConflictError('Advance is already cancelled');
      advance.status = 'cancelled'; advance.cancelReason = reason; advance.cancelledByUserId = userId; advance.cancelledAt = new Date();
      await repo.save(advance);
    });
    return this.bill(admissionId);
  },

  /**
   * Converts the running bill into ONE invoice in the shared invoices/invoice_items tables. The invoice is written the same
   * way billingService.create does it (INV sequence via nextSequenceNumber, subtotal/discount/tax/total, paid 0, balance =
   * total, status open) but inside this transaction, so the account lock, the invoice and the locked charge lines commit
   * atomically. Advances are applied as Payment rows (method 'ipd_advance') with the paid/balance/status maths of
   * billingService.addPayment. Idempotent: a finalized account returns its existing invoice.
   */
  async finalize(admissionId: number, input: FinalizeInput, userId: number) {
    const outcome = await AppDataSource.transaction(async (manager) => {
      const account = await lockAccount(manager, admissionId);
      if (account.status === 'finalized') return { alreadyFinalized: true };
      const adm = await admissionRow(manager, admissionId, true);
      if (adm.status !== 'discharged') throw new ConflictError('Discharge the patient before finalizing the inpatient bill');
      await accrueRoomCharges(manager, account, adm, userId);
      const charges = await manager.getRepository(InpatientCharge).find({ where: { accountId: account.id, status: 'active' }, order: { chargeDate: 'ASC', id: 'ASC' } });
      if (!charges.length) throw new ValidationError('There are no active charges to bill');
      const subtotal = charges.reduce((sum, c) => sum + cents(c.amount), 0);
      const discount = cents(input.discount);
      const tax = cents(input.tax);
      if (discount > subtotal) throw new ValidationError('Discount cannot exceed the bill subtotal');
      const total = Math.max(0, subtotal - discount + tax);
      assertInvoiceAmount(subtotal + tax);
      const invoiceRepo = manager.getRepository(Invoice);
      const notes = [`Inpatient final bill for admission ${adm.admissionNumber}`, input.notes || null].filter(Boolean).join('\n');
      const invoice = await invoiceRepo.save(invoiceRepo.create({
        invoiceNumber: await nextSequenceNumber(manager, 'INV', 'INV', 6), patientId: account.patientId, status: 'open',
        subtotal: fromCents(subtotal), discount: fromCents(discount), tax: fromCents(tax), total: fromCents(total), paidAmount: '0.00', balanceAmount: fromCents(total),
        dueDate: null, notes, createdById: userId,
      }));
      const itemRepo = manager.getRepository(InvoiceItem);
      await itemRepo.save(charges.map((c) => itemRepo.create({
        invoiceId: invoice.id, chargeId: c.chargeMasterId, description: `${CATEGORY_LABEL[c.category]}: ${c.description} (${c.chargeDate})`.slice(0, 255),
        quantity: c.quantity, unitPrice: c.unitPrice, total: c.amount,
      })));
      let paid = 0;
      if (input.applyAdvances) {
        const advanceRepo = manager.getRepository(InpatientAdvance);
        const advances = await advanceRepo.createQueryBuilder('advance').setLock('pessimistic_write')
          .where('advance.account_id = :accountId AND advance.status = :status AND advance.applied_payment_id IS NULL', { accountId: account.id, status: 'active' })
          .orderBy('advance.received_at', 'ASC').addOrderBy('advance.id', 'ASC').getMany();
        for (const advance of advances) {
          const apply = Math.min(cents(advance.amount), total - paid);
          if (apply <= 0) break;
          const payment = await manager.getRepository(Payment).save(manager.getRepository(Payment).create({ invoiceId: invoice.id, amount: fromCents(apply), method: 'ipd_advance', referenceNumber: advance.receiptNumber, paidAt: new Date(), createdById: userId }));
          advance.appliedPaymentId = payment.id; advance.appliedAmount = fromCents(apply);
          await advanceRepo.save(advance);
          paid += apply;
        }
      }
      if (paid > 0) {
        const balance = total - paid;
        invoice.paidAmount = fromCents(paid); invoice.balanceAmount = fromCents(balance); invoice.status = balance === 0 ? 'paid' : 'partially_paid';
        await invoiceRepo.save(invoice);
      }
      account.status = 'finalized'; account.invoiceId = invoice.id; account.discount = fromCents(discount); account.tax = fromCents(tax);
      account.finalizedAt = new Date(); account.finalizedByUserId = userId;
      await manager.getRepository(InpatientBillingAccount).save(account);
      return { alreadyFinalized: false };
    });
    return { ...outcome, ...(await this.bill(admissionId)) };
  },
};

export type InpatientBill = Awaited<ReturnType<typeof loadBill>>;
export const _internal = { accrueRoomCharges, In };
