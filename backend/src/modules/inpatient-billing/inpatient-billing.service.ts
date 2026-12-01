import { In, IsNull, Not, type EntityManager } from 'typeorm';
import { AppDataSource } from '../../config/data-source.js';
import { ChargeMaster, Invoice, InvoiceItem, PatientAuditLog, Payment } from '../../database/entities/index.js';
import { InpatientAdvance } from '../../database/entities/InpatientAdvance.js';
import { InpatientBillingAccount } from '../../database/entities/InpatientBillingAccount.js';
import { InpatientCharge } from '../../database/entities/InpatientCharge.js';
import { InpatientRoomTariff } from '../../database/entities/InpatientRoomTariff.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import { nextSequenceNumber } from '../patients/services/number-sequence.service.js';
import { applyPackageCoverage, packagesService } from './packages.service.js';
import { addDays, admissionRow, assertInvoiceAmount, assertOpen, cancelCharge, cents, emergencyRow, fromCents, lineAmountCents, lockAccount, lockEmergencyAccount, today, type AdmissionRow } from './inpatient-billing.shared.js';
import { BILL_HEADS, BILL_HEAD_LABEL, headFromText, headOfLine, totalsByHead } from './bill-heads.js';
import type { AdmissionListInput, AdvanceInput, ChargeInput, EmergencyFinalizeInput, FinalizeInput, PatientBillsInput, TariffInput, TariffUpdate, UpdateChargeInput } from './inpatient-billing.validators.js';

const CATEGORIES = ['room', 'service', 'professional', 'pharmacy', 'other'] as const;
const CATEGORY_LABEL: Record<string, string> = { room: 'Room', service: 'Service', professional: 'Professional fee', pharmacy: 'Pharmacy', other: 'Other' };
const MAX_STAY_DAYS = 3660;
const like = (search: string) => `%${search.replace(/[%_\\]/g, '\\$&')}%`;
/** Whose running bill: an admission (inpatient) or an emergency (ER) case. */
export type BillTarget = { kind: 'ip'; id: number } | { kind: 'er'; id: number };
const ip = (id: number): BillTarget => ({ kind: 'ip', id });
const asTarget = (t: number | BillTarget): BillTarget => (typeof t === 'number' ? ip(t) : t);

/** Locks the bill account of an admission or ER case; fromDate = first day a charge may be dated. */
async function lockTarget(manager: EntityManager, target: BillTarget) {
  if (target.kind === 'ip') return { account: await lockAccount(manager, target.id), fromDate: (await admissionRow(manager, target.id)).admittedOn };
  return { account: await lockEmergencyAccount(manager, target.id), fromDate: (await emergencyRow(manager, target.id)).admittedOn };
}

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
  const tariffs: Array<{ wardId: number; bedId: number | null; rate: string; effectiveFrom: string; gstRate: string | null; nursingRate: string | null; housekeepingRate: string | null; admissionFee: string | null }> = wardIds.length ? (await manager.query(
    `SELECT ward_id AS wardId, bed_id AS bedId, daily_rate AS rate, gst_rate AS gstRate, nursing_rate AS nursingRate, housekeeping_rate AS housekeepingRate, admission_fee AS admissionFee, DATE_FORMAT(effective_from, '%Y-%m-%d') AS effectiveFrom FROM inpatient_room_tariffs WHERE is_active = 1 AND ward_id IN (${wardIds.map(() => '?').join(',')}) ORDER BY effective_from DESC, id DESC`, wardIds,
  )).map((t: Record<string, unknown>) => ({ wardId: Number(t.wardId), bedId: t.bedId == null ? null : Number(t.bedId), rate: String(t.rate), effectiveFrom: String(t.effectiveFrom), gstRate: t.gstRate == null ? null : String(t.gstRate), nursingRate: t.nursingRate == null ? null : String(t.nursingRate), housekeepingRate: t.housekeepingRate == null ? null : String(t.housekeepingRate), admissionFee: t.admissionFee == null ? null : String(t.admissionFee) })) : [];
  const rateFor = (bedId: number, wardId: number, day: string) =>
    tariffs.find((t) => t.wardId === wardId && t.bedId === bedId && t.effectiveFrom <= day)
    ?? tariffs.find((t) => t.wardId === wardId && t.bedId === null && t.effectiveFrom <= day);

  const repo = manager.getRepository(InpatientCharge);
  // Daily lines made here: room rent, plus nursing and housekeeping per day and the one-time admission charge when the
  // ward's rate has them. Each has a key, so running this again updates lines instead of adding them twice.
  const OURS = /^(ROOM|NURSE|HK|ADM):/;
  const existing = (await repo.find({ where: { accountId: account.id, accrualKey: Not(IsNull()) } })).filter((c) => OURS.test(c.accrualKey!));
  const byKey = new Map(existing.map((c) => [c.accrualKey!, c]));
  const wanted = new Set<string>();
  const sync = async (line: { key: string; day: string; category: 'room' | 'service'; billHead: string | null; description: string; rate: string | null; gstRate: string | null; wardId: number; bedId: number }) => {
    const rate = line.rate == null ? 0 : cents(line.rate);
    if (!(rate > 0)) return; // not set for this ward: an older line (if any) is taken off below
    wanted.add(line.key);
    const current = byKey.get(line.key);
    if (current?.status === 'cancelled') { if (line.category === 'room') result.waived += 1; return; }
    if (current) {
      if (current.bedId === line.bedId && cents(current.unitPrice) === rate && Number(current.gstRate ?? 0) === Number(line.gstRate ?? 0)) { if (line.category === 'room') result.unchanged += 1; return; }
      await repo.save(cancelCharge(current, 'Recalculated: bed or ward rate changed', userId));
      result.cancelled += 1;
    }
    await repo.save(repo.create({
      accountId: account.id, admissionId: adm.id, category: line.category, ...(line.billHead ? { billHead: line.billHead } : {}), chargeDate: line.day, description: line.description,
      chargeMasterId: null, doctorId: null, wardId: line.wardId, bedId: line.bedId, allocationId: null, quantity: '1.00', unitPrice: fromCents(rate),
      amount: fromCents(rate), gstRate: line.gstRate && Number(line.gstRate) > 0 ? line.gstRate : null, status: 'active', accrualKey: line.key, createdByUserId: userId,
    }));
    if (line.category === 'room') result.created += 1;
  };
  for (const day of days) {
    const bedId = bedFor(day);
    const bed = beds.get(bedId);
    const tariff = bed ? rateFor(bedId, bed.wardId, day) : undefined;
    if (!bed || !tariff) {
      result.missingTariffDays.push(day);
      const current = byKey.get(`ROOM:${adm.id}:${day}`);
      if (current && current.status !== 'cancelled') { await repo.save(cancelCharge(current, 'Recalculated: no room tariff applies to this day', userId)); result.cancelled += 1; }
      continue;
    }
    const at = { day, wardId: bed.wardId, bedId };
    await sync({ ...at, key: `ROOM:${adm.id}:${day}`, category: 'room', billHead: null, description: `Room charge - ${bed.wardName} / Bed ${bed.number}`, rate: tariff.rate, gstRate: tariff.gstRate });
    await sync({ ...at, key: `NURSE:${adm.id}:${day}`, category: 'service', billHead: 'nursing', description: `Nursing charges - ${bed.wardName}`, rate: tariff.nursingRate, gstRate: null });
    await sync({ ...at, key: `HK:${adm.id}:${day}`, category: 'service', billHead: 'housekeeping', description: 'Housekeeping', rate: tariff.housekeepingRate, gstRate: null });
    if (day === days[0]) await sync({ ...at, key: `ADM:${adm.id}`, category: 'service', billHead: 'admission', description: 'Admission charges', rate: tariff.admissionFee, gstRate: null });
  }
  for (const charge of existing) {
    if (charge.status !== 'cancelled' && !wanted.has(charge.accrualKey!)) {
      await repo.save(cancelCharge(charge, 'Recalculated: day is outside the billable stay or the ward rate no longer has it', userId));
      result.cancelled += 1;
    }
  }
  // A treatment package on this bill covers the room/nursing days it includes.
  await applyPackageCoverage(manager, account.id, adm.admittedOn);
  return result;
}

async function loadBill(manager: EntityManager, target: BillTarget) {
  const admission = target.kind === 'ip' ? await admissionRow(manager, target.id) : await emergencyRow(manager, target.id);
  const account = await manager.getRepository(InpatientBillingAccount).findOne({ where: target.kind === 'ip' ? { admissionId: target.id } : { emergencyCaseId: target.id } });
  // An ER bill whose patient was admitted: its lines are on this inpatient bill now.
  let movedTo: { admissionId: number; admissionNumber: string } | null = null;
  if (account?.status === 'moved' && account.movedToAccountId) {
    const [m] = await manager.query('SELECT a.id, a.admission_number AS admissionNumber FROM inpatient_billing_accounts acc JOIN admissions a ON a.id = acc.admission_id WHERE acc.id = ?', [account.movedToAccountId]);
    if (m) movedTo = { admissionId: Number(m.id), admissionNumber: String(m.admissionNumber) };
  }
  const lines = account ? (await manager.query(
    `SELECT c.id, c.category, c.bill_head AS billHead, c.gst_rate AS gstRate, DATE_FORMAT(c.charge_date, '%Y-%m-%d') AS chargeDate, c.description, c.charge_master_id AS chargeMasterId, c.doctor_id AS doctorId,
       d.name AS doctorName, c.allocation_id AS allocationId, c.quantity, c.unit_price AS unitPrice, c.amount, c.status, c.cancel_reason AS cancelReason,
       c.cancelled_at AS cancelledAt, cu.full_name AS cancelledByName, c.created_at AS createdAt, u.full_name AS createdByName
     FROM inpatient_charges c LEFT JOIN doctor_master d ON d.id = c.doctor_id LEFT JOIN users u ON u.id = c.created_by_user_id LEFT JOIN users cu ON cu.id = c.cancelled_by_user_id
     WHERE c.account_id = ? ORDER BY c.charge_date ASC, c.id ASC`, [account.id],
  )).map((r: Record<string, unknown>) => ({ ...r, id: Number(r.id), quantity: Number(r.quantity), unitPrice: Number(r.unitPrice), amount: Number(r.amount), gstRate: r.gstRate == null ? null : Number(r.gstRate), chargeMasterId: r.chargeMasterId == null ? null : Number(r.chargeMasterId), doctorId: r.doctorId == null ? null : Number(r.doctorId), allocationId: r.allocationId == null ? null : Number(r.allocationId) })).map((r: Record<string, unknown>) => ({ ...r, head: headOfLine(r as { billHead: string | null; category: string; description: string }) })) : [];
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
    kind: target.kind, movedTo,
    admission,
    account: account ? { id: account.id, status: account.status, invoiceId: account.invoiceId, finalizedAt: account.finalizedAt, discount: Number(account.discount), tax: Number(account.tax) } : { id: null, status: 'open' as const, invoiceId: null, finalizedAt: null, discount: 0, tax: 0 },
    treatmentPackage: target.kind === 'ip' ? await packagesService.onBill(manager, account?.id ?? null) : null,
    lines, advances, byCategory, byHead: totalsByHead(lines as Array<{ head: (typeof BILL_HEADS)[number][0]; status: string; amount: number }>), invoice,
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
  billHeads() {
    return BILL_HEADS.map(([key, label]) => ({ key, label }));
  },
  async chargeItems(search: string) {
    // Best matches first: exact name / code, then names starting with the text, then whole-word matches, then the rest
    // (so "oxygen" lists "Oxygen (per hour)" before "...consumables (oxygenator...)").
    const term = search.trim();
    const esc = term.replace(/[%_\\]/g, '\\$&');
    const rows = await AppDataSource.query(
      `SELECT id, code, name, category, unit_price AS unitPrice FROM charge_master WHERE is_active = 1 AND (name LIKE ? OR code LIKE ? OR category LIKE ?)
       ORDER BY CASE WHEN LOWER(name) = LOWER(?) OR LOWER(code) = LOWER(?) THEN 0
                     WHEN name LIKE ? OR code LIKE ? THEN 1
                     WHEN name LIKE ? OR name LIKE ? OR name LIKE ? THEN 2
                     WHEN name LIKE ? OR code LIKE ? THEN 3 ELSE 4 END, name ASC LIMIT 50`,
      [like(search), like(search), like(search), term, term, `${esc}%`, `${esc}%`, `% ${esc}%`, `%(${esc}%`, `%-${esc}%`, like(search), like(search)],
    );
    // Services (the same list the OP bill uses) come first, so one price per item across OP, OT, ER and IP bills.
    // Only items for inpatient billing (IP / Both) with a real price (starter placeholders are left out).
    const services = await AppDataSource.query(
      `SELECT s.id, s.service_code AS code, s.service_name AS name, COALESCE(c.name, '') AS category, s.default_price AS unitPrice
       FROM service_master s LEFT JOIN service_categories c ON c.id = s.category_id
       WHERE s.is_active = 1 AND s.billing_applicable IN ('IP', 'Both') AND (s.description IS NULL OR s.description NOT LIKE 'Starter catalog: placeholder price%')
         AND (s.service_name LIKE ? OR s.service_code LIKE ? OR c.name LIKE ?)
       ORDER BY CASE WHEN LOWER(s.service_name) = LOWER(?) THEN 0 WHEN s.service_name LIKE ? THEN 1 ELSE 2 END, s.service_name ASC LIMIT 30`,
      [like(search), like(search), like(search), term, `${esc}%`],
    );
    return [
      ...services.map((r: Record<string, unknown>) => ({ ...r, id: Number(r.id), unitPrice: Number(r.unitPrice), source: 'service' })),
      ...rows.map((r: Record<string, unknown>) => ({ ...r, id: Number(r.id), unitPrice: Number(r.unitPrice), source: 'charge' })),
    ];
  },
  /** Medicines from the list with the rate from the last stock import (Excel), for adding to an inpatient bill. */
  async medicineRates(search: string) {
    const term = search.trim();
    if (term.length < 2) return [];
    const rows = await AppDataSource.query(
      `SELECT m.id, m.brand_name AS name, m.generic_name AS genericName, m.strength, m.form,
         (SELECT b.selling_price FROM inventory_batches b WHERE b.medication_id = m.id ORDER BY b.id DESC LIMIT 1) AS rate
       FROM medications m WHERE m.is_active = 1 AND (m.brand_name LIKE ? OR m.generic_name LIKE ? OR m.medicine_code LIKE ?)
       ORDER BY CASE WHEN m.brand_name LIKE ? THEN 0 ELSE 1 END, m.brand_name LIMIT 30`,
      [like(search), like(search), like(search), `${term.replace(/[%_\\]/g, '\\$&')}%`],
    );
    return rows.map((r: Record<string, unknown>) => ({ ...r, id: Number(r.id), rate: r.rate == null ? null : Number(r.rate) }));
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
      `SELECT t.id, t.ward_id AS wardId, w.name AS wardName, t.bed_id AS bedId, b.number AS bedNumber, t.daily_rate AS dailyRate, t.gst_rate AS gstRate, t.nursing_rate AS nursingRate, t.housekeeping_rate AS housekeepingRate, t.admission_fee AS admissionFee,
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
      const saved = await repo.save(repo.create({ wardId: input.wardId, bedId: input.bedId ?? null, dailyRate: input.dailyRate.toFixed(2), gstRate: input.gstRate ? input.gstRate.toFixed(2) : null, nursingRate: input.nursingRate ? input.nursingRate.toFixed(2) : null, housekeepingRate: input.housekeepingRate ? input.housekeepingRate.toFixed(2) : null, admissionFee: input.admissionFee ? input.admissionFee.toFixed(2) : null, effectiveFrom: input.effectiveFrom, notes: input.notes || null, isActive: true, createdByUserId: userId }));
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

  async bill(admissionId: number) { return loadBill(AppDataSource.manager, ip(admissionId)); },
  async billFor(target: BillTarget) { return loadBill(AppDataSource.manager, target); },

  async accrueRoomCharges(admissionId: number, userId: number) {
    const result = await AppDataSource.transaction(async (manager) => {
      const account = await lockAccount(manager, admissionId);
      assertOpen(account);
      return accrueRoomCharges(manager, account, await admissionRow(manager, admissionId), userId);
    });
    return { accrual: result, bill: await this.bill(admissionId) };
  },

  async addCharge(t: number | BillTarget, input: ChargeInput, userId: number) {
    const target = asTarget(t);
    await AppDataSource.transaction(async (manager) => {
      const { account, fromDate } = await lockTarget(manager, target);
      assertOpen(account);
      const now = await today(manager);
      const chargeDate = input.chargeDate ?? now;
      if (chargeDate < fromDate || chargeDate > now) throw new ValidationError(target.kind === 'ip' ? 'Charge date must be between the admission date and today' : 'Charge date must be between the emergency visit date and today');
      let description = input.description || null;
      let unitPrice = input.unitPrice ?? null;
      let chargeMasterId: number | null = null;
      let billHead: string | null = input.billHead ?? null;
      let gstRate: string | null = input.gstRate ? input.gstRate.toFixed(2) : null;
      // A medicine from the list: named on the bill, filed under Pharmacy charges, priced from the last stock import
      // unless a rate was typed. Medora's stock is not changed (stock lives in the hospital's pharmacy software).
      if (input.category === 'pharmacy') {
        const [med] = await manager.query('SELECT id, brand_name AS name, strength, gst_rate AS gst FROM medications WHERE id = ? AND is_active = 1', [input.medicationId]);
        if (!med) throw new ValidationError('Medicine not found in the list');
        const name = [med.name, med.strength && !String(med.name).includes(med.strength) ? med.strength : null].filter(Boolean).join(' ');
        description = description ? `${name} - ${description}` : name;
        billHead = 'pharmacy';
        if (unitPrice == null) { const [last] = await manager.query('SELECT selling_price AS price FROM inventory_batches WHERE medication_id = ? ORDER BY id DESC LIMIT 1', [med.id]); unitPrice = last ? Number(last.price) : null; }
        if (unitPrice == null) throw new ValidationError('No rate on file for this medicine; type the rate');
        gstRate = med.gst && Number(med.gst) > 0 ? med.gst : null;
      }
      if (input.chargeMasterId) {
        const charge = await manager.getRepository(ChargeMaster).createQueryBuilder('charge').setLock('pessimistic_read').where('charge.id = :id', { id: input.chargeMasterId }).getOne();
        if (!charge || !charge.isActive) throw new ValidationError('Selected charge is invalid or inactive');
        chargeMasterId = charge.id;
        billHead = billHead ?? headFromText(charge.category) ?? headFromText(charge.name);
        gstRate = charge.gstRate && Number(charge.gstRate) > 0 ? charge.gstRate : null;
        unitPrice = Number(charge.unitPrice);
        description = description ? `${charge.name} - ${description}` : charge.name;
      }
      let doctorId: number | null = null;
      if (input.doctorId) {
        const [doctor] = await manager.query('SELECT id, name FROM doctor_master WHERE id = ?', [input.doctorId]);
        if (!doctor) throw new ValidationError('Doctor not found');
        doctorId = Number(doctor.id);
        if (!description) description = `Professional fee - ${doctor.name}`;
        // Name the doctor on the bill line (also for price-list items such as "Surgeon fee - major surgery").
        else if (!description.includes(doctor.name)) description = `${description} - ${doctor.name}`;
      }
      if (unitPrice == null || !description) throw new ValidationError('Description and unit price are required');
      const amount = lineAmountCents(input.quantity, unitPrice);
      const repo = manager.getRepository(InpatientCharge);
      await repo.save(repo.create({
        accountId: account.id, admissionId: account.admissionId, category: input.category, billHead: billHead ?? headOfLine({ category: input.category, description }), chargeDate, description: description.slice(0, 255), chargeMasterId, doctorId,
        wardId: null, bedId: null, allocationId: null, quantity: input.quantity.toFixed(2), unitPrice: unitPrice.toFixed(2), amount: fromCents(amount), gstRate,
        status: 'active', accrualKey: null, createdByUserId: userId,
      }));
      if (target.kind === 'ip') await applyPackageCoverage(manager, account.id, fromDate);
    });
    return this.billFor(target);
  },

  /**
   * Corrects a bill line in place (no extra cancelled copy on the bill). What changed is written to the patient's
   * audit log. Room rent (recalculated from the ward rate) and ward-issued medicines cannot be edited.
   */
  async updateCharge(t: number | BillTarget, chargeId: number, input: UpdateChargeInput, userId: number) {
    const target = asTarget(t);
    await AppDataSource.transaction(async (manager) => {
      const { account } = await lockTarget(manager, target);
      assertOpen(account);
      const repo = manager.getRepository(InpatientCharge);
      const charge = await repo.createQueryBuilder('charge').setLock('pessimistic_write').where('charge.id = :chargeId AND charge.account_id = :accountId', { chargeId, accountId: account.id }).getOne();
      if (!charge) throw new NotFoundError('Charge line not found on this bill');
      if (charge.status === 'in_package') throw new ConflictError('This charge is included in the treatment package; remove the package to change it');
      if (charge.status !== 'active') throw new ConflictError('A removed line cannot be edited');
      if (charge.billHead === 'package') throw new ConflictError('The package line cannot be edited here; use Remove package and apply the right one');
      if (charge.category === 'room') throw new ConflictError('Room rent comes from the ward rate: change the rate and press Add room rent');
      if (charge.category === 'pharmacy' && charge.allocationId) throw new ConflictError('Ward-issued medicines are corrected by returning the medicine to pharmacy');
      const before = { description: charge.description, billHead: charge.billHead, quantity: charge.quantity, unitPrice: charge.unitPrice, gstRate: charge.gstRate, doctorId: charge.doctorId, amount: charge.amount };
      if (input.doctorId !== undefined) {
        if (input.doctorId !== null) {
          const [doctor] = await manager.query('SELECT id FROM doctor_master WHERE id = ?', [input.doctorId]);
          if (!doctor) throw new ValidationError('Doctor not found');
        }
        charge.doctorId = input.doctorId;
        if (charge.category === 'professional' && input.doctorId === null) charge.category = 'service';
        else if (input.doctorId !== null && charge.category === 'service') charge.category = 'professional';
      }
      if (input.description !== undefined) charge.description = input.description.slice(0, 255);
      if (input.billHead !== undefined) charge.billHead = input.billHead;
      if (input.quantity !== undefined) charge.quantity = input.quantity.toFixed(2);
      if (input.unitPrice !== undefined) charge.unitPrice = input.unitPrice.toFixed(2);
      if (input.gstRate !== undefined) charge.gstRate = input.gstRate && input.gstRate > 0 ? input.gstRate.toFixed(2) : null;
      charge.amount = fromCents(Math.round(Number(charge.quantity) * cents(charge.unitPrice)));
      await repo.save(charge);
      const after = { description: charge.description, billHead: charge.billHead, quantity: charge.quantity, unitPrice: charge.unitPrice, gstRate: charge.gstRate, doctorId: charge.doctorId, amount: charge.amount };
      await manager.getRepository(PatientAuditLog).save({ patientId: account.patientId, action: 'inpatient_charge_edited', changedById: userId, changeSummary: `Bill line edited: ${before.description} → ${after.description} (${before.amount} → ${after.amount})`.slice(0, 255), beforeData: JSON.stringify(before), afterData: JSON.stringify(after) });
      // An edited line (e.g. a new bill head) may now fall inside the package cover.
      if (target.kind === 'ip') await applyPackageCoverage(manager, account.id, (await admissionRow(manager, target.id)).admittedOn);
    });
    return this.billFor(target);
  },

  async cancelCharge(t: number | BillTarget, chargeId: number, reason: string, userId: number) {
    const target = asTarget(t);
    await AppDataSource.transaction(async (manager) => {
      const { account } = await lockTarget(manager, target);
      assertOpen(account);
      const repo = manager.getRepository(InpatientCharge);
      const charge = await repo.createQueryBuilder('charge').setLock('pessimistic_write').where('charge.id = :chargeId AND charge.account_id = :accountId', { chargeId, accountId: account.id }).getOne();
      if (!charge) throw new NotFoundError('Charge line not found on this bill');
      if (charge.status === 'in_package') throw new ConflictError('This charge is included in the treatment package; remove the package to bill it separately');
      if (charge.status !== 'active') throw new ConflictError('Charge line is already cancelled');
      if (charge.billHead === 'package') throw new ConflictError('Use Remove package: removing only the package line would leave the included charges unbilled');
      // Ward-issued medicines (from Medora stock) are credited by returning them; a medicine added on the bill is removed like any charge.
      if (charge.category === 'pharmacy' && charge.allocationId) throw new ConflictError('Ward-issued medicines are credited by returning the medicine to pharmacy');
      // Room lines keep their accrual key so the day stays waived on later recalculation.
      await repo.save(cancelCharge(charge, reason, userId, charge.category === 'room'));
    });
    return this.billFor(target);
  },

  async addAdvance(t: number | BillTarget, input: AdvanceInput, userId: number) {
    const target = asTarget(t);
    await AppDataSource.transaction(async (manager) => {
      const { account } = await lockTarget(manager, target);
      assertOpen(account);
      const repo = manager.getRepository(InpatientAdvance);
      await repo.save(repo.create({ accountId: account.id, admissionId: account.admissionId, receiptNumber: target.kind === 'er' ? await nextSequenceNumber(manager, 'ER_ADV', 'ERA', 6) : await nextSequenceNumber(manager, 'IPB_ADV', 'IPA', 6), amount: input.amount.toFixed(2), method: input.method, reference: input.reference || null, status: 'active', receivedByUserId: userId, appliedPaymentId: null, appliedAmount: '0.00' }));
    });
    return this.billFor(target);
  },

  async cancelAdvance(t: number | BillTarget, advanceId: number, reason: string, userId: number) {
    const target = asTarget(t);
    await AppDataSource.transaction(async (manager) => {
      const { account } = await lockTarget(manager, target);
      assertOpen(account);
      const repo = manager.getRepository(InpatientAdvance);
      const advance = await repo.createQueryBuilder('advance').setLock('pessimistic_write').where('advance.id = :advanceId AND advance.account_id = :accountId', { advanceId, accountId: account.id }).getOne();
      if (!advance) throw new NotFoundError('Advance not found on this bill');
      if (advance.status !== 'active') throw new ConflictError('Advance is already cancelled');
      advance.status = 'cancelled'; advance.cancelReason = reason; advance.cancelledByUserId = userId; advance.cancelledAt = new Date();
      await repo.save(advance);
    });
    return this.billFor(target);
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
        invoiceId: invoice.id, chargeId: c.chargeMasterId, description: `${BILL_HEAD_LABEL[headOfLine(c)]}: ${c.description} (${c.chargeDate})`.slice(0, 255),
        quantity: c.quantity, unitPrice: c.unitPrice, total: c.amount, gstRate: c.gstRate,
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

  /**
   * Final bill for a patient who went home from the ER (a patient admitted from the ER has these lines on the inpatient
   * bill instead). One invoice from the running bill, each line under its heading as section, so it prints like an OP
   * bill titled "Emergency Bill". Advances are applied first, then the payments taken now (one or split).
   */
  async emergencyFinalize(caseId: number, input: EmergencyFinalizeInput, userId: number) {
    const target: BillTarget = { kind: 'er', id: caseId };
    await AppDataSource.transaction(async (manager) => {
      const account = await lockEmergencyAccount(manager, caseId);
      assertOpen(account, 'finalized again');
      const er = await emergencyRow(manager, caseId);
      if (er.caseStatus === 'admitted') throw new ConflictError('The patient was admitted: the ER charges belong on the inpatient bill');
      const charges = await manager.getRepository(InpatientCharge).find({ where: { accountId: account.id, status: 'active' }, order: { chargeDate: 'ASC', id: 'ASC' } });
      if (!charges.length) throw new ValidationError('There are no charges to bill');
      const subtotal = charges.reduce((sum, c) => sum + cents(c.amount), 0);
      const discount = cents(input.discount);
      if (discount > subtotal) throw new ValidationError('Discount cannot exceed the bill subtotal');
      const total = subtotal - discount;
      assertInvoiceAmount(subtotal);
      const invoiceRepo = manager.getRepository(Invoice);
      const invoice = await invoiceRepo.save(invoiceRepo.create({
        invoiceNumber: await nextSequenceNumber(manager, 'INV', 'INV', 6), patientId: account.patientId, status: 'open',
        subtotal: fromCents(subtotal), discount: fromCents(discount), tax: '0.00', total: fromCents(total), paidAmount: '0.00', balanceAmount: fromCents(total),
        dueDate: null, notes: [`Emergency bill | Case: ${er.admissionNumber}`, input.notes || null].filter(Boolean).join(' | '), createdById: userId,
      }));
      const itemRepo = manager.getRepository(InvoiceItem);
      await itemRepo.save(charges.map((c) => itemRepo.create({
        invoiceId: invoice.id, chargeId: c.chargeMasterId, description: c.description.slice(0, 255), quantity: c.quantity, unitPrice: c.unitPrice, total: c.amount,
        gstRate: c.gstRate, section: BILL_HEAD_LABEL[headOfLine(c)] ?? null, doctorId: c.doctorId,
      })));
      const paymentRepo = manager.getRepository(Payment);
      let paid = 0;
      const advanceRepo = manager.getRepository(InpatientAdvance);
      const advances = await advanceRepo.createQueryBuilder('advance').setLock('pessimistic_write')
        .where('advance.account_id = :accountId AND advance.status = :status AND advance.applied_payment_id IS NULL', { accountId: account.id, status: 'active' })
        .orderBy('advance.received_at', 'ASC').addOrderBy('advance.id', 'ASC').getMany();
      for (const advance of advances) {
        const apply = Math.min(cents(advance.amount), total - paid);
        if (apply <= 0) break;
        const payment = await paymentRepo.save(paymentRepo.create({ invoiceId: invoice.id, amount: fromCents(apply), method: 'ipd_advance', referenceNumber: advance.receiptNumber, paidAt: new Date(), createdById: userId }));
        advance.appliedPaymentId = payment.id; advance.appliedAmount = fromCents(apply);
        await advanceRepo.save(advance);
        paid += apply;
      }
      for (const p of input.payments) {
        const amount = cents(p.amount);
        if (paid + amount > total) throw new ValidationError(`Payment is more than the balance of ${fromCents(total - paid)}`);
        await paymentRepo.save(paymentRepo.create({ invoiceId: invoice.id, amount: fromCents(amount), method: p.method, referenceNumber: p.reference || `ER bill ${invoice.invoiceNumber}`, paidAt: new Date(), createdById: userId }));
        paid += amount;
      }
      if (paid > 0 || total === 0) {
        invoice.paidAmount = fromCents(paid); invoice.balanceAmount = fromCents(total - paid); invoice.status = total - paid === 0 ? 'paid' : 'partially_paid';
        await invoiceRepo.save(invoice);
      }
      account.status = 'finalized'; account.invoiceId = invoice.id; account.discount = fromCents(discount); account.tax = '0.00';
      account.finalizedAt = new Date(); account.finalizedByUserId = userId;
      await manager.getRepository(InpatientBillingAccount).save(account);
    });
    return this.billFor(target);
  },

  /**
   * Everyone with a bill in progress, one row each: patients in the ER, admitted patients, and discharged patients whose
   * final bill is not made yet (show 'all' adds finished bills of the last 60 days). Charges so far exclude room rent
   * not yet added (it is added at the final bill).
   */
  async patientBills(filters: PatientBillsInput) {
    const all = filters.show === 'all';
    const term = filters.search?.trim();
    const sums = `COALESCE((SELECT SUM(c.amount) FROM inpatient_charges c WHERE c.account_id = acc.id AND c.status = 'active'), 0) AS charges,
       COALESCE((SELECT SUM(x.amount) FROM inpatient_advances x WHERE x.account_id = acc.id AND x.status = 'active'), 0) AS advances,
       COALESCE((SELECT COUNT(*) FROM inpatient_charges c WHERE c.account_id = acc.id AND c.status = 'active'), 0) AS lineCount,
       inv.invoice_number AS invoiceNumber, inv.total AS invoiceTotal, inv.balance_amount AS invoiceBalance`;
    const search = (numberCol: string) => (term ? ` AND (p.mrd_number LIKE ? OR CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name) LIKE ? OR ${numberCol} LIKE ?)` : '');
    const params = term ? [like(term), like(term), like(term)] : [];
    const ipRows = await AppDataSource.query(
      `SELECT 'ip' AS kind, a.id, a.admission_number AS number, a.patient_id AS patientId, p.mrd_number AS mrdNumber, CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name) AS patientName,
         CONCAT(w.name, ' / ', b.number) AS place, a.status AS stayStatus, a.admitted_at AS since, a.discharged_at AS leftAt, COALESCE(acc.status, 'open') AS billStatus, ${sums}
       FROM admissions a JOIN patients p ON p.id = a.patient_id JOIN beds b ON b.id = a.bed_id JOIN wards w ON w.id = b.ward_id
       LEFT JOIN inpatient_billing_accounts acc ON acc.admission_id = a.id LEFT JOIN invoices inv ON inv.id = acc.invoice_id
       WHERE (a.status <> 'discharged' OR COALESCE(acc.status, 'open') = 'open'${all ? ' OR a.discharged_at >= NOW() - INTERVAL 60 DAY' : ''})${search('a.admission_number')}
       ORDER BY a.admitted_at DESC LIMIT 300`, params);
    const erRows = await AppDataSource.query(
      `SELECT 'er' AS kind, e.id, e.case_number AS number, e.patient_id AS patientId, p.mrd_number AS mrdNumber, CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name) AS patientName,
         'Emergency' AS place, e.status AS stayStatus, e.triaged_at AS since, e.disposition_at AS leftAt, COALESCE(acc.status, 'open') AS billStatus, ${sums}
       FROM emergency_cases e JOIN patients p ON p.id = e.patient_id
       LEFT JOIN inpatient_billing_accounts acc ON acc.emergency_case_id = e.id LEFT JOIN invoices inv ON inv.id = acc.invoice_id
       WHERE COALESCE(acc.status, 'open') <> 'moved'
         AND (e.status IN ('waiting', 'in_care')
           OR (acc.status = 'open' AND (EXISTS (SELECT 1 FROM inpatient_charges c WHERE c.account_id = acc.id AND c.status = 'active') OR EXISTS (SELECT 1 FROM inpatient_advances x WHERE x.account_id = acc.id AND x.status = 'active')))
           ${all ? "OR (acc.status = 'finalized' AND e.disposition_at >= NOW() - INTERVAL 60 DAY)" : ''})${search('e.case_number')}
       ORDER BY e.triaged_at DESC LIMIT 300`, params);
    return [...erRows, ...ipRows].map((r: Record<string, unknown>) => {
      const charges = Number(r.charges); const advances = Number(r.advances);
      const finalized = r.billStatus === 'finalized';
      return {
        kind: r.kind as 'ip' | 'er', id: Number(r.id), number: String(r.number), patientId: Number(r.patientId), mrdNumber: r.mrdNumber, patientName: r.patientName, place: r.place,
        stayStatus: r.stayStatus, since: r.since, leftAt: r.leftAt, billStatus: r.billStatus, lineCount: Number(r.lineCount), charges, advances,
        invoiceNumber: r.invoiceNumber ?? null,
        balance: finalized ? Number(r.invoiceBalance ?? 0) : Number(fromCents(cents(charges) - cents(advances))),
      };
    }).sort((a, b) => new Date(String(b.since)).getTime() - new Date(String(a.since)).getTime());
  },

};

export type InpatientBill = Awaited<ReturnType<typeof loadBill>>;
export const _internal = { accrueRoomCharges, In };

/**
 * Patient admitted from the ER: the ER running bill (lines and advances) moves onto the inpatient bill, each line tagged
 * with the ER case number, and the ER bill is marked 'moved'. caseIds: only those cases; otherwise every ER case of the
 * patient that is still in the ER. Runs inside the admission / ER disposition transaction.
 */
export async function moveEmergencyBillsToAdmission(manager: EntityManager, admissionId: number, userId: number | null, caseIds?: number[]) {
  const [adm] = await manager.query('SELECT patient_id AS patientId FROM admissions WHERE id = ?', [admissionId]);
  if (!adm) return 0;
  const rows: Array<{ id: number; caseNumber: string }> = caseIds?.length
    ? await manager.query(`SELECT acc.id, e.case_number AS caseNumber FROM inpatient_billing_accounts acc JOIN emergency_cases e ON e.id = acc.emergency_case_id WHERE acc.status = 'open' AND acc.emergency_case_id IN (${caseIds.map(() => '?').join(',')}) FOR UPDATE`, caseIds)
    : await manager.query("SELECT acc.id, e.case_number AS caseNumber FROM inpatient_billing_accounts acc JOIN emergency_cases e ON e.id = acc.emergency_case_id WHERE acc.status = 'open' AND acc.patient_id = ? AND e.status IN ('waiting', 'in_care') FOR UPDATE", [Number(adm.patientId)]);
  if (!rows.length) return 0;
  const target = await lockAccount(manager, admissionId);
  if (target.status !== 'open') return 0;
  let moved = 0;
  for (const row of rows) {
    const from = Number(row.id);
    await manager.query("UPDATE inpatient_charges SET description = LEFT(CONCAT(description, ' (', ?, ')'), 255) WHERE account_id = ? AND LOCATE(?, description) = 0", [row.caseNumber, from, row.caseNumber]);
    const [{ n }] = await manager.query("SELECT COUNT(*) AS n FROM inpatient_charges WHERE account_id = ? AND status = 'active'", [from]);
    await manager.query('UPDATE inpatient_charges SET account_id = ?, admission_id = ? WHERE account_id = ?', [target.id, admissionId, from]);
    await manager.query('UPDATE inpatient_advances SET account_id = ?, admission_id = ? WHERE account_id = ?', [target.id, admissionId, from]);
    await manager.query("UPDATE inpatient_billing_accounts SET status = 'moved', moved_to_account_id = ? WHERE id = ?", [target.id, from]);
    await manager.getRepository(PatientAuditLog).save({ patientId: Number(adm.patientId), action: 'emergency_bill_moved', changedById: userId, changeSummary: `ER bill ${row.caseNumber} (${Number(n)} line(s)) moved to the inpatient bill`, beforeData: null, afterData: JSON.stringify({ fromAccountId: from, toAccountId: target.id }) });
    moved += 1;
  }
  return moved;
}
