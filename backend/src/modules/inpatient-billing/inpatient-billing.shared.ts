import type { EntityManager } from 'typeorm';
import { InpatientBillingAccount } from '../../database/entities/InpatientBillingAccount.js';
import { InpatientCharge } from '../../database/entities/InpatientCharge.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';

/** Integer cents from a decimal string/number (2 dp values only). */
export const cents = (value: string | number) => Math.round(Number(value) * 100);
export const fromCents = (value: number) => (value / 100).toFixed(2);
/** Largest amount that still fits the existing invoices/invoice_items decimal(12,2) columns. */
const MAX_INVOICE_CENTS = 99_999_999_999;

/** quantity (2 dp) x unit price (2 dp) rounded half-up to cents, computed exactly with BigInt. */
export function lineAmountCents(quantity: number | string, unitPrice: number | string): number {
  const q = BigInt(Math.round(Number(quantity) * 100));
  const p = BigInt(cents(unitPrice));
  const value = Number((q * p + 50n) / 100n);
  if (value > MAX_INVOICE_CENTS) throw new ValidationError('Line amount is too large');
  return value;
}
export const assertInvoiceAmount = (value: number) => { if (value > MAX_INVOICE_CENTS) throw new ValidationError('Bill total is too large'); };

export const addDays = (date: string, days: number) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};

export async function today(manager: EntityManager): Promise<string> {
  const [clock] = await manager.query("SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS today");
  return clock.today as string;
}

export interface AdmissionRow {
  id: number; admissionNumber: string; patientId: number; status: string; admittedAt: Date; dischargedAt: Date | null;
  admittedOn: string; dischargedOn: string | null; bedId: number; bedNumber: string; wardId: number; wardName: string;
  mrdNumber: string; patientName: string; doctorName: string | null;
}

export async function admissionRow(manager: EntityManager, admissionId: number, forUpdate = false): Promise<AdmissionRow> {
  if (forUpdate) await manager.query('SELECT id FROM admissions WHERE id = ? FOR UPDATE', [admissionId]);
  const [row] = await manager.query(
    `SELECT a.id, a.admission_number AS admissionNumber, a.patient_id AS patientId, a.status, a.admitted_at AS admittedAt, a.discharged_at AS dischargedAt,
      DATE_FORMAT(a.admitted_at, '%Y-%m-%d') AS admittedOn, DATE_FORMAT(a.discharged_at, '%Y-%m-%d') AS dischargedOn,
      a.bed_id AS bedId, b.number AS bedNumber, w.id AS wardId, w.name AS wardName, p.mrd_number AS mrdNumber,
      CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name) AS patientName, d.name AS doctorName
     FROM admissions a JOIN patients p ON p.id = a.patient_id JOIN beds b ON b.id = a.bed_id JOIN wards w ON w.id = b.ward_id
     LEFT JOIN doctor_master d ON d.id = a.doctor_id WHERE a.id = ?`, [admissionId]);
  if (!row) throw new NotFoundError('Admission not found');
  return { ...row, id: Number(row.id), patientId: Number(row.patientId), bedId: Number(row.bedId), wardId: Number(row.wardId) };
}

/**
 * Creates (if needed) and row-locks the billing account of an admission. Every write that changes an admission's
 * running bill takes this lock first, so charge lines, advances, issues, returns and finalization are serialized.
 */
export async function lockAccount(manager: EntityManager, admissionId: number): Promise<InpatientBillingAccount> {
  const find = () => manager.getRepository(InpatientBillingAccount).createQueryBuilder('account')
    .setLock('pessimistic_write').where('account.admission_id = :admissionId', { admissionId }).getOne();
  let account = await find();
  if (account) return account;
  await manager.query("INSERT IGNORE INTO inpatient_billing_accounts (admission_id, patient_id, status) SELECT id, patient_id, 'open' FROM admissions WHERE id = ?", [admissionId]);
  account = await find();
  if (!account) throw new NotFoundError('Admission not found');
  return account;
}

export function assertOpen(account: InpatientBillingAccount, action = 'changed') {
  if (account.status === 'moved') throw new ConflictError('This emergency bill was moved to the patient\'s inpatient bill; make changes there');
  if (account.status !== 'open') throw new ConflictError(`The bill for this ${account.admissionId ? 'admission' : 'emergency visit'} is finalized and cannot be ${action}`);
}

/** Creates (if needed) and row-locks the running bill of an emergency (ER) case. */
export async function lockEmergencyAccount(manager: EntityManager, caseId: number): Promise<InpatientBillingAccount> {
  const find = () => manager.getRepository(InpatientBillingAccount).createQueryBuilder('account')
    .setLock('pessimistic_write').where('account.emergency_case_id = :caseId', { caseId }).getOne();
  let account = await find();
  if (account) return account;
  await manager.query("INSERT IGNORE INTO inpatient_billing_accounts (admission_id, emergency_case_id, patient_id, status) SELECT NULL, id, patient_id, 'open' FROM emergency_cases WHERE id = ?", [caseId]);
  account = await find();
  if (!account) throw new NotFoundError('Emergency case not found');
  return account;
}

/**
 * An emergency case in the same shape as an admission row, so one bill screen and one printed sheet serve both:
 * number = ER case number, "ward" = Emergency, admitted = triage time, discharged = time the patient left the ER.
 */
export async function emergencyRow(manager: EntityManager, caseId: number): Promise<AdmissionRow & { caseStatus: string }> {
  const [row] = await manager.query(
    `SELECT e.id, e.case_number AS admissionNumber, e.patient_id AS patientId, e.status AS caseStatus, e.triaged_at AS admittedAt, e.disposition_at AS dischargedAt,
      DATE_FORMAT(e.triaged_at, '%Y-%m-%d') AS admittedOn, DATE_FORMAT(e.disposition_at, '%Y-%m-%d') AS dischargedOn,
      p.mrd_number AS mrdNumber, CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name) AS patientName
     FROM emergency_cases e JOIN patients p ON p.id = e.patient_id WHERE e.id = ?`, [caseId]);
  if (!row) throw new NotFoundError('Emergency case not found');
  // "discharged" = left the ER (went home or admitted); waiting / in care = still in the ER.
  const status = row.caseStatus === 'waiting' || row.caseStatus === 'in_care' ? 'in_er' : 'discharged';
  return { ...row, id: Number(row.id), patientId: Number(row.patientId), status, bedId: 0, bedNumber: '', wardId: 0, wardName: 'Emergency', doctorName: null };
}

export function cancelCharge(charge: InpatientCharge, reason: string, userId: number | null, keepAccrualKey = false) {
  charge.status = 'cancelled';
  charge.cancelReason = reason.slice(0, 500);
  charge.cancelledByUserId = userId;
  charge.cancelledAt = new Date();
  if (!keepAccrualKey) charge.accrualKey = null;
  return charge;
}
