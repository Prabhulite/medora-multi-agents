import { api } from '../../lib/api';

interface Envelope<T> { success: boolean; data: T }

export type TpaStatus = 'draft' | 'submitted' | 'query' | 'approved' | 'denied' | 'enhancement_requested' | 'final_submitted' | 'final_approved' | 'settled' | 'cancelled';
export type TpaAction = 'submit' | 'raise_query' | 'answer_query' | 'approve' | 'deny' | 'request_enhancement' | 'approve_enhancement' | 'submit_final' | 'final_approve' | 'settle' | 'cancel';
export type TpaDocumentType = 'id_proof' | 'policy_card' | 'pre_auth_form' | 'doctor_notes' | 'investigation_reports' | 'discharge_summary' | 'final_bill' | 'consent_form';

export interface TpaCase {
  id: number; caseNumber: string; status: TpaStatus;
  patientId: number; patientName: string; mrdNumber: string; admissionId: number | null; admissionNumber: string | null;
  companyId: number; companyName: string; companyType: string; tpaName: string | null; policyNumber: string; memberNumber: string | null; payerReference: string | null;
  diagnosis: string; plannedTreatment: string | null;
  estimatedAmount: number; requestedAmount: number; approvedAmount: number; finalBillAmount: number | null; finalApprovedAmount: number | null;
  deductions: number; settledAmount: number | null; settlementReference: string | null; patientShare: number | null;
  awaitingSince: string | null; minutesOverdue: number; submittedAt: string | null; approvedAt: string | null; finalSubmittedAt: string | null;
  finalApprovedAt: string | null; settledAt: string | null; createdAt: string; updatedAt: string; allowedActions: TpaAction[];
}
export interface TpaCaseDetail extends TpaCase {
  documents: Array<{ type: TpaDocumentType; label: string; received: boolean; receivedAt: string | null; note: string | null }>;
  events: Array<{ id: number; type: string; fromStatus: string | null; toStatus: string | null; amount: number | null; note: string | null; userName: string | null; createdAt: string }>;
}
export interface TpaDashboard {
  counts: { draft: number; awaitingInsurer: number; queries: number; approved: number; finalApproved: number; denied: number };
  overdue: number; receivable: number; settledLast30Days: number; deductionsLast30Days: number;
  denialRatePercent: number | null; averageApprovalMinutes: number | null;
  ageing: Array<{ companyId: number; companyName: string; cases: number; total: number; d0_30: number; d31_60: number; d61_90: number; d90Plus: number }>;
}
export interface NewTpaCase { patientId: number; admissionId?: number | null; companyId: number; tpaName?: string | null; policyNumber: string; memberNumber?: string | null; diagnosis: string; plannedTreatment?: string | null; estimatedAmount?: number; requestedAmount?: number }
export interface Insurer { id: number; code: string; name: string; companyType: string; isActive: boolean }

const get = async <T,>(path: string, params?: object) => (await api.get<Envelope<T>>(path, { params })).data.data;

export const tpaApi = {
  dashboard: () => get<TpaDashboard>('/tpa/dashboard'),
  list: (filters: { status?: string; search?: string; open?: boolean }) => get<TpaCase[]>('/tpa/cases', { status: filters.status || undefined, search: filters.search?.trim() || undefined, open: filters.open ? '1' : undefined }),
  get: (id: number) => get<TpaCaseDetail>(`/tpa/cases/${id}`),
  create: async (body: NewTpaCase) => (await api.post<Envelope<TpaCaseDetail>>('/tpa/cases', body)).data.data,
  setDocument: async (id: number, type: TpaDocumentType, received: boolean) => (await api.put<Envelope<TpaCaseDetail>>(`/tpa/cases/${id}/documents/${type}`, { received })).data.data,
  act: async (id: number, body: { action: TpaAction; amount?: number | null; note?: string | null; reference?: string | null }) => (await api.post<Envelope<TpaCaseDetail>>(`/tpa/cases/${id}/actions`, body)).data.data,
  insurers: () => get<Insurer[]>('/credit-companies/companies'),
  admissions: (patientId: number) => get<Array<{ id: number; admissionNumber: string; status: string; admittedAt: string }>>('/inpatient/admissions', { patientId }),
};

export const STATUS_LABEL: Record<TpaStatus, string> = {
  draft: 'Draft', submitted: 'Pre-auth sent', query: 'Query from insurer', approved: 'Approved', denied: 'Denied',
  enhancement_requested: 'Enhancement sent', final_submitted: 'Final bill sent', final_approved: 'Final approved', settled: 'Settled', cancelled: 'Cancelled',
};

/** Button text and the fields each action asks for. */
export const ACTION_FORM: Record<TpaAction, { label: string; amount?: string; note?: string; reference?: string; danger?: boolean }> = {
  submit: { label: 'Send pre-auth to insurer' },
  raise_query: { label: 'Insurer raised a query', note: "Insurer's query" },
  answer_query: { label: 'Reply sent', note: 'What was sent' },
  approve: { label: 'Record approval', amount: 'Amount approved (₹)', reference: 'Claim / approval no. (optional)' },
  deny: { label: 'Record denial', note: 'Reason given by insurer', danger: true },
  request_enhancement: { label: 'Request enhancement', amount: 'Additional amount (₹)', note: 'Why more is needed' },
  approve_enhancement: { label: 'Enhancement approved', amount: 'Additional amount approved (₹)' },
  submit_final: { label: 'Send final bill', amount: 'Final bill amount (₹)' },
  final_approve: { label: 'Record final approval', amount: 'Final amount approved (₹)', reference: 'Claim no. (optional)' },
  settle: { label: 'Record payment received', amount: 'Amount received (₹)', reference: 'UTR / cheque no.' },
  cancel: { label: 'Cancel case', note: 'Reason', danger: true },
};
