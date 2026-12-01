import type { EntityManager } from 'typeorm';
import { AppDataSource } from '../../config/data-source.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import { nextSequenceNumber } from '../patients/services/number-sequence.service.js';
import {
  allowedActions, DOCUMENT_LABELS, DOCUMENT_TYPES, minutesOverdue, OPEN_STATUSES, patientShare, transition, TpaRuleError,
  type TpaAction, type TpaActionInput, type TpaCaseState, type TpaDocumentType, type TpaStatus,
} from './tpa-workflow.js';

type Row = Record<string, any>;
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export interface CreateTpaCaseInput {
  patientId: number; admissionId?: number | null; companyId: number; coverageId?: number | null; tpaName?: string | null;
  policyNumber: string; memberNumber?: string | null; diagnosis: string; plannedTreatment?: string | null;
  estimatedAmount?: number; requestedAmount?: number;
}
export interface UpdateTpaCaseInput { tpaName?: string | null; policyNumber?: string; memberNumber?: string | null; diagnosis?: string; plannedTreatment?: string | null; estimatedAmount?: number; requestedAmount?: number; payerReference?: string | null }
export interface ListTpaInput { status?: string; companyId?: number; patientId?: number; admissionId?: number; search?: string; open?: boolean }

const CASE_SELECT = `SELECT c.*, p.mrd_number, CONCAT_WS(' ', p.first_name, p.last_name) AS patient_name, co.name AS company_name, co.company_type,
  a.admission_number FROM tpa_cases c JOIN patients p ON p.id = c.patient_id JOIN credit_companies co ON co.id = c.company_id
  LEFT JOIN admissions a ON a.id = c.admission_id`;

function view(row: Row) {
  const status = row.status as TpaStatus;
  const finalStage = Boolean(row.final_submitted_at);
  return {
    id: Number(row.id), caseNumber: row.case_number, status,
    patientId: Number(row.patient_id), patientName: row.patient_name, mrdNumber: row.mrd_number,
    admissionId: num(row.admission_id), admissionNumber: row.admission_number ?? null,
    companyId: Number(row.company_id), companyName: row.company_name, companyType: row.company_type, coverageId: num(row.coverage_id),
    tpaName: row.tpa_name, policyNumber: row.policy_number, memberNumber: row.member_number, payerReference: row.payer_reference,
    diagnosis: row.diagnosis, plannedTreatment: row.planned_treatment,
    estimatedAmount: Number(row.estimated_amount), requestedAmount: Number(row.requested_amount), approvedAmount: Number(row.approved_amount),
    finalBillAmount: num(row.final_bill_amount), finalApprovedAmount: num(row.final_approved_amount), deductions: Number(row.deductions),
    settledAmount: num(row.settled_amount), settlementReference: row.settlement_reference,
    patientShare: patientShare(num(row.final_bill_amount), num(row.final_approved_amount), Number(row.approved_amount)),
    awaitingSince: row.awaiting_since, minutesOverdue: minutesOverdue(status, row.awaiting_since),
    submittedAt: row.submitted_at, approvedAt: row.approved_at, finalSubmittedAt: row.final_submitted_at, finalApprovedAt: row.final_approved_at, settledAt: row.settled_at,
    createdAt: row.created_at, updatedAt: row.updated_at,
    allowedActions: allowedActions(status, finalStage),
  };
}

async function loadRow(manager: EntityManager, id: number, lock = false): Promise<Row> {
  const [row] = await manager.query(`${CASE_SELECT} WHERE c.id = ?${lock ? ' FOR UPDATE' : ''}`, [id]);
  if (!row) throw new NotFoundError('TPA case not found');
  return row;
}

async function documents(manager: EntityManager, caseId: number) {
  const rows: Row[] = await manager.query('SELECT document_type, received, received_at, note FROM tpa_case_documents WHERE case_id = ?', [caseId]);
  return DOCUMENT_TYPES.map((type) => {
    const r = rows.find((x) => x.document_type === type);
    return { type, label: DOCUMENT_LABELS[type], received: Boolean(r && Number(r.received)), receivedAt: r?.received_at ?? null, note: r?.note ?? null };
  });
}

async function event(manager: EntityManager, caseId: number, eventType: string, from: string | null, to: string | null, amount: number | null, note: string | null, userId: number | null) {
  await manager.query('INSERT INTO tpa_case_events (case_id, event_type, from_status, to_status, amount, note, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)', [caseId, eventType, from, to, amount, note, userId]);
}

export const tpaService = {
  async list(input: ListTpaInput) {
    const where: string[] = []; const params: unknown[] = [];
    if (input.status) { where.push('c.status = ?'); params.push(input.status); }
    if (input.open) { where.push(`c.status IN (${OPEN_STATUSES.map(() => '?').join(',')})`); params.push(...OPEN_STATUSES); }
    if (input.companyId) { where.push('c.company_id = ?'); params.push(input.companyId); }
    if (input.patientId) { where.push('c.patient_id = ?'); params.push(input.patientId); }
    if (input.admissionId) { where.push('c.admission_id = ?'); params.push(input.admissionId); }
    if (input.search?.trim()) {
      const s = `%${input.search.trim().replace(/[%_\\]/g, '\\$&')}%`;
      where.push('(c.case_number LIKE ? OR p.mrd_number LIKE ? OR p.first_name LIKE ? OR p.last_name LIKE ? OR c.policy_number LIKE ? OR c.payer_reference LIKE ?)');
      params.push(s, s, s, s, s, s);
    }
    const rows: Row[] = await AppDataSource.query(`${CASE_SELECT}${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY c.updated_at DESC LIMIT 300`, params);
    return rows.map(view);
  },

  async get(id: number) {
    const manager = AppDataSource.manager;
    const row = await loadRow(manager, id);
    const events: Row[] = await manager.query('SELECT e.*, u.full_name AS user_name FROM tpa_case_events e LEFT JOIN users u ON u.id = e.user_id WHERE e.case_id = ? ORDER BY e.created_at ASC, e.id ASC', [id]);
    return {
      ...view(row),
      documents: await documents(manager, id),
      events: events.map((e) => ({ id: Number(e.id), type: e.event_type, fromStatus: e.from_status, toStatus: e.to_status, amount: num(e.amount), note: e.note, userName: e.user_name, createdAt: e.created_at })),
    };
  },

  async create(input: CreateTpaCaseInput, userId: number | null) {
    return AppDataSource.transaction(async (manager) => {
      const [patient] = await manager.query('SELECT id FROM patients WHERE id = ? AND is_active = 1', [input.patientId]);
      if (!patient) throw new NotFoundError('Active patient not found');
      const [company] = await manager.query('SELECT id, is_active FROM credit_companies WHERE id = ?', [input.companyId]);
      if (!company || !Number(company.is_active)) throw new ValidationError('Choose an active insurer / credit company');
      if (input.admissionId) {
        const [adm] = await manager.query('SELECT id, patient_id FROM admissions WHERE id = ?', [input.admissionId]);
        if (!adm || Number(adm.patient_id) !== input.patientId) throw new ValidationError('This admission does not belong to the patient');
        const [open] = await manager.query(`SELECT case_number FROM tpa_cases WHERE admission_id = ? AND status IN (${OPEN_STATUSES.map(() => '?').join(',')})`, [input.admissionId, ...OPEN_STATUSES]);
        if (open) throw new ConflictError(`This admission already has an open TPA case (${open.case_number})`);
      }
      if (input.coverageId) {
        const [cov] = await manager.query('SELECT id FROM credit_company_coverages WHERE id = ? AND patient_id = ? AND company_id = ?', [input.coverageId, input.patientId, input.companyId]);
        if (!cov) throw new ValidationError('The coverage does not match this patient and insurer');
      }
      const caseNumber = await nextSequenceNumber(manager, 'TPA', 'PA', 5);
      const result = await manager.query(
        `INSERT INTO tpa_cases (case_number, patient_id, admission_id, company_id, coverage_id, tpa_name, policy_number, member_number, diagnosis, planned_treatment, estimated_amount, requested_amount, created_by_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [caseNumber, input.patientId, input.admissionId ?? null, input.companyId, input.coverageId ?? null, input.tpaName?.trim() || null, input.policyNumber.trim(), input.memberNumber?.trim() || null,
          input.diagnosis.trim(), input.plannedTreatment?.trim() || null, input.estimatedAmount ?? 0, input.requestedAmount ?? input.estimatedAmount ?? 0, userId],
      );
      const id = Number(result.insertId);
      await manager.query(`INSERT INTO tpa_case_documents (case_id, document_type) VALUES ${DOCUMENT_TYPES.map(() => '(?, ?)').join(', ')}`, DOCUMENT_TYPES.flatMap((t) => [id, t]));
      await event(manager, id, 'created', null, 'draft', input.requestedAmount ?? input.estimatedAmount ?? null, null, userId);
      return id;
    }).then((id) => this.get(id));
  },

  /** Details can be corrected while the case is still a draft (amounts) or open (references, notes). */
  async update(id: number, input: UpdateTpaCaseInput, userId: number | null) {
    await AppDataSource.transaction(async (manager) => {
      const row = await loadRow(manager, id, true);
      if (!OPEN_STATUSES.includes(row.status)) throw new ConflictError('This case is closed');
      if ((input.requestedAmount !== undefined || input.estimatedAmount !== undefined) && row.status !== 'draft') throw new ConflictError('Amounts can be changed only before submitting; use an enhancement request instead');
      const sets: string[] = []; const params: unknown[] = [];
      const put = (col: string, value: unknown) => { sets.push(`${col} = ?`); params.push(value); };
      if (input.tpaName !== undefined) put('tpa_name', input.tpaName?.trim() || null);
      if (input.policyNumber !== undefined) put('policy_number', input.policyNumber.trim());
      if (input.memberNumber !== undefined) put('member_number', input.memberNumber?.trim() || null);
      if (input.diagnosis !== undefined) put('diagnosis', input.diagnosis.trim());
      if (input.plannedTreatment !== undefined) put('planned_treatment', input.plannedTreatment?.trim() || null);
      if (input.estimatedAmount !== undefined) put('estimated_amount', input.estimatedAmount);
      if (input.requestedAmount !== undefined) put('requested_amount', input.requestedAmount);
      if (input.payerReference !== undefined) put('payer_reference', input.payerReference?.trim() || null);
      if (!sets.length) return;
      await manager.query(`UPDATE tpa_cases SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
      await event(manager, id, 'details_updated', row.status, row.status, null, Object.keys(input).join(', '), userId);
    });
    return this.get(id);
  },

  async setDocument(id: number, type: TpaDocumentType, received: boolean, note: string | null, userId: number | null) {
    await AppDataSource.transaction(async (manager) => {
      const row = await loadRow(manager, id, true);
      if (!OPEN_STATUSES.includes(row.status)) throw new ConflictError('This case is closed');
      await manager.query('UPDATE tpa_case_documents SET received = ?, received_at = ?, note = ?, updated_by_id = ? WHERE case_id = ? AND document_type = ?', [received ? 1 : 0, received ? new Date() : null, note?.trim() || null, userId, id, type]);
    });
    return this.get(id);
  },

  async act(id: number, input: TpaActionInput, userId: number | null) {
    await AppDataSource.transaction(async (manager) => {
      const row = await loadRow(manager, id, true);
      const docs = await documents(manager, id);
      const state: TpaCaseState = {
        status: row.status, requestedAmount: Number(row.requested_amount), approvedAmount: Number(row.approved_amount),
        finalBillAmount: num(row.final_bill_amount), finalApprovedAmount: num(row.final_approved_amount), finalSubmittedAt: row.final_submitted_at, documentsReceived: docs.filter((d) => d.received).map((d) => d.type),
      };
      let t;
      try { t = transition(state, input); } catch (err) {
        if (err instanceof TpaRuleError) throw new ValidationError(err.message);
        throw err;
      }
      const columns: Record<string, string> = { requestedAmount: 'requested_amount', approvedAmount: 'approved_amount', finalBillAmount: 'final_bill_amount', finalApprovedAmount: 'final_approved_amount', deductions: 'deductions', settledAmount: 'settled_amount', payerReference: 'payer_reference', settlementReference: 'settlement_reference' };
      const sets = ['status = ?', 'awaiting_since = ?']; const params: unknown[] = [t.to, t.awaiting ? new Date() : null];
      for (const [key, value] of Object.entries(t.set)) { sets.push(`${columns[key]} = ?`); params.push(value); }
      for (const stamp of t.stamps) sets.push(`${stamp} = CURRENT_TIMESTAMP`);
      await manager.query(`UPDATE tpa_cases SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
      await event(manager, id, t.event, row.status, t.to, input.amount ?? null, [input.note?.trim(), input.reference?.trim() ? `Ref: ${input.reference.trim()}` : ''].filter(Boolean).join(' · ') || null, userId);
    });
    return this.get(id);
  },

  /** Desk dashboard: work waiting, money approved but not received, ageing by insurer, denial rate and turnaround. */
  async dashboard() {
    const byStatus: Row[] = await AppDataSource.query('SELECT status, COUNT(*) n, COALESCE(SUM(requested_amount),0) requested, COALESCE(SUM(approved_amount),0) approved FROM tpa_cases GROUP BY status');
    const count = (s: string) => Number(byStatus.find((r) => r.status === s)?.n ?? 0);
    const waiting: Row[] = await AppDataSource.query("SELECT status, awaiting_since FROM tpa_cases WHERE status IN ('submitted','enhancement_requested','final_submitted') AND awaiting_since IS NOT NULL");
    const ageing: Row[] = await AppDataSource.query(`SELECT co.id company_id, co.name company_name,
        SUM(CASE WHEN DATEDIFF(CURDATE(), DATE(c.final_approved_at)) <= 30 THEN c.final_approved_amount ELSE 0 END) d0_30,
        SUM(CASE WHEN DATEDIFF(CURDATE(), DATE(c.final_approved_at)) BETWEEN 31 AND 60 THEN c.final_approved_amount ELSE 0 END) d31_60,
        SUM(CASE WHEN DATEDIFF(CURDATE(), DATE(c.final_approved_at)) BETWEEN 61 AND 90 THEN c.final_approved_amount ELSE 0 END) d61_90,
        SUM(CASE WHEN DATEDIFF(CURDATE(), DATE(c.final_approved_at)) > 90 THEN c.final_approved_amount ELSE 0 END) d90_plus,
        COUNT(*) cases, SUM(c.final_approved_amount) total
      FROM tpa_cases c JOIN credit_companies co ON co.id = c.company_id WHERE c.status = 'final_approved' GROUP BY co.id, co.name ORDER BY total DESC`);
    const [decided] = await AppDataSource.query("SELECT SUM(event_type = 'denied') denied, SUM(event_type IN ('approved','partially_approved')) approved FROM tpa_case_events WHERE created_at >= DATE_SUB(NOW(), INTERVAL 90 DAY)");
    const [tat] = await AppDataSource.query("SELECT AVG(TIMESTAMPDIFF(MINUTE, submitted_at, approved_at)) minutes FROM tpa_cases WHERE submitted_at IS NOT NULL AND approved_at IS NOT NULL AND submitted_at >= DATE_SUB(NOW(), INTERVAL 90 DAY)");
    const [money] = await AppDataSource.query(`SELECT
        COALESCE(SUM(CASE WHEN status = 'final_approved' THEN final_approved_amount END), 0) receivable,
        COALESCE(SUM(CASE WHEN status = 'settled' AND settled_at >= DATE_SUB(NOW(), INTERVAL 30 DAY) THEN settled_amount END), 0) settled30,
        COALESCE(SUM(CASE WHEN status = 'settled' AND settled_at >= DATE_SUB(NOW(), INTERVAL 30 DAY) THEN deductions END), 0) deductions30
      FROM tpa_cases`);
    const denied = Number(decided?.denied ?? 0); const approvedN = Number(decided?.approved ?? 0);
    return {
      counts: { draft: count('draft'), awaitingInsurer: count('submitted') + count('enhancement_requested') + count('final_submitted'), queries: count('query'), approved: count('approved'), finalApproved: count('final_approved'), denied: count('denied') },
      overdue: waiting.filter((w) => minutesOverdue(w.status, w.awaiting_since) > 0).length,
      receivable: Number(money.receivable), settledLast30Days: Number(money.settled30), deductionsLast30Days: Number(money.deductions30),
      denialRatePercent: denied + approvedN ? Math.round((denied / (denied + approvedN)) * 1000) / 10 : null,
      averageApprovalMinutes: tat?.minutes === null || tat?.minutes === undefined ? null : Math.round(Number(tat.minutes)),
      ageing: ageing.map((a) => ({ companyId: Number(a.company_id), companyName: a.company_name, cases: Number(a.cases), total: Number(a.total), d0_30: Number(a.d0_30), d31_60: Number(a.d31_60), d61_90: Number(a.d61_90), d90Plus: Number(a.d90_plus) })),
    };
  },
};

export type { TpaAction };
