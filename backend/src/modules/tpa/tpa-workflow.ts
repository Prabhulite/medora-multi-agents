/**
 * Cashless insurance (TPA) case workflow. Pure rules: which action is allowed in which state, what it needs,
 * and what it changes. The service applies them in a transaction and writes the timeline.
 *
 * draft → submitted → (query ⇄ answered) → approved | denied
 * approved → enhancement_requested → approved (more approved, or enhancement refused)
 * approved → final_submitted → (query ⇄ answered) → final_approved → settled
 * any open case → cancelled
 */

export const TPA_STATUSES = ['draft', 'submitted', 'query', 'approved', 'denied', 'enhancement_requested', 'final_submitted', 'final_approved', 'settled', 'cancelled'] as const;
export type TpaStatus = (typeof TPA_STATUSES)[number];

export const TPA_ACTIONS = ['submit', 'raise_query', 'answer_query', 'approve', 'deny', 'request_enhancement', 'approve_enhancement', 'submit_final', 'final_approve', 'settle', 'cancel'] as const;
export type TpaAction = (typeof TPA_ACTIONS)[number];

export const DOCUMENT_TYPES = ['id_proof', 'policy_card', 'pre_auth_form', 'doctor_notes', 'investigation_reports', 'discharge_summary', 'final_bill', 'consent_form'] as const;
export type TpaDocumentType = (typeof DOCUMENT_TYPES)[number];

export const DOCUMENT_LABELS: Record<TpaDocumentType, string> = {
  id_proof: 'Patient ID proof', policy_card: 'Policy / e-card', pre_auth_form: 'Pre-authorisation form (signed)', doctor_notes: "Doctor's notes",
  investigation_reports: 'Investigation reports', discharge_summary: 'Discharge summary', final_bill: 'Final bill (itemised)', consent_form: 'Consent form',
};

/** Needed before the pre-authorisation request and before the final bill go to the insurer. */
export const REQUIRED_FOR_SUBMIT: TpaDocumentType[] = ['id_proof', 'policy_card', 'pre_auth_form'];
export const REQUIRED_FOR_FINAL: TpaDocumentType[] = ['discharge_summary', 'final_bill'];

/**
 * IRDAI Master Circular on Health Insurance (May 2024): decide cashless pre-authorisation within 1 hour and final
 * discharge authorisation within 3 hours of the request. Shown as "overdue" so the desk follows up.
 */
export const RESPONSE_LIMIT_MINUTES: Partial<Record<TpaStatus, number>> = { submitted: 60, enhancement_requested: 60, final_submitted: 180 };

export const OPEN_STATUSES: TpaStatus[] = ['draft', 'submitted', 'query', 'approved', 'enhancement_requested', 'final_submitted', 'final_approved'];

export interface TpaCaseState {
  status: TpaStatus;
  requestedAmount: number;
  approvedAmount: number;
  finalBillAmount: number | null;
  finalApprovedAmount?: number | null;
  finalSubmittedAt: Date | string | null;
  documentsReceived: TpaDocumentType[];
}

export interface TpaActionInput { action: TpaAction; amount?: number | null; note?: string | null; reference?: string | null; deductions?: number | null }

/** What the action changes on the case (amounts are absolute new values). */
export interface TpaTransition {
  to: TpaStatus;
  event: string;
  set: Partial<{ requestedAmount: number; approvedAmount: number; finalBillAmount: number; finalApprovedAmount: number; deductions: number; settledAmount: number; payerReference: string; settlementReference: string }>;
  stamps: Array<'submitted_at' | 'approved_at' | 'final_submitted_at' | 'final_approved_at' | 'settled_at'>;
  /** Waiting on the insurer from now (for the response-time limit), or not waiting. */
  awaiting: boolean;
}

export class TpaRuleError extends Error {}

const money = (n: number) => Math.round(n * 100) / 100;
const needAmount = (input: TpaActionInput, what: string) => {
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw new TpaRuleError(`Enter the ${what}`);
  return money(amount);
};
const needNote = (input: TpaActionInput, what: string) => {
  const note = (input.note ?? '').trim();
  if (note.length < 3) throw new TpaRuleError(`Write the ${what}`);
  return note;
};
const missing = (state: TpaCaseState, required: TpaDocumentType[]) => required.filter((d) => !state.documentsReceived.includes(d));

const ALLOWED: Record<TpaAction, TpaStatus[]> = {
  submit: ['draft'],
  raise_query: ['submitted', 'enhancement_requested', 'final_submitted'],
  answer_query: ['query'],
  approve: ['submitted', 'query'],
  deny: ['submitted', 'query', 'enhancement_requested'],
  request_enhancement: ['approved'],
  approve_enhancement: ['enhancement_requested'],
  submit_final: ['approved'],
  final_approve: ['final_submitted', 'query'],
  settle: ['final_approved'],
  cancel: ['draft', 'submitted', 'query', 'approved', 'denied', 'enhancement_requested', 'final_submitted', 'final_approved'],
};

export function allowedActions(status: TpaStatus, finalStage: boolean): TpaAction[] {
  return TPA_ACTIONS.filter((a) => ALLOWED[a].includes(status) && !(status === 'query' && ((a === 'approve' && finalStage) || (a === 'final_approve' && !finalStage))));
}

export function transition(state: TpaCaseState, input: TpaActionInput): TpaTransition {
  const finalStage = Boolean(state.finalSubmittedAt);
  if (!allowedActions(state.status, finalStage).includes(input.action)) {
    throw new TpaRuleError(`Cannot ${input.action.replace(/_/g, ' ')} a case that is ${state.status.replace(/_/g, ' ')}`);
  }
  switch (input.action) {
    case 'submit': {
      if (state.requestedAmount <= 0) throw new TpaRuleError('Enter the amount requested before submitting');
      const gaps = missing(state, REQUIRED_FOR_SUBMIT);
      if (gaps.length) throw new TpaRuleError(`Tick these documents first: ${gaps.map((d) => DOCUMENT_LABELS[d]).join(', ')}`);
      return { to: 'submitted', event: 'submitted', set: {}, stamps: ['submitted_at'], awaiting: true };
    }
    case 'raise_query':
      needNote(input, "insurer's query");
      return { to: 'query', event: 'query_raised', set: {}, stamps: [], awaiting: false };
    case 'answer_query': {
      needNote(input, 'reply sent to the insurer');
      const to: TpaStatus = finalStage ? 'final_submitted' : state.approvedAmount > 0 ? 'enhancement_requested' : 'submitted';
      return { to, event: 'query_answered', set: {}, stamps: [], awaiting: true };
    }
    case 'approve': {
      const amount = needAmount(input, 'amount approved');
      if (amount > state.requestedAmount) throw new TpaRuleError('Approved amount is more than the amount requested');
      return { to: 'approved', event: amount < state.requestedAmount ? 'partially_approved' : 'approved', set: { approvedAmount: amount, ...(input.reference?.trim() ? { payerReference: input.reference.trim() } : {}) }, stamps: ['approved_at'], awaiting: false };
    }
    case 'deny': {
      needNote(input, 'reason the insurer gave');
      // Refusing an enhancement keeps the earlier approval.
      if (state.status === 'enhancement_requested' || (state.status === 'query' && state.approvedAmount > 0)) return { to: 'approved', event: 'enhancement_denied', set: {}, stamps: [], awaiting: false };
      return { to: 'denied', event: 'denied', set: {}, stamps: [], awaiting: false };
    }
    case 'request_enhancement': {
      const extra = needAmount(input, 'additional amount requested');
      return { to: 'enhancement_requested', event: 'enhancement_requested', set: { requestedAmount: money(state.requestedAmount + extra) }, stamps: [], awaiting: true };
    }
    case 'approve_enhancement': {
      const extra = needAmount(input, 'additional amount approved');
      const approved = money(state.approvedAmount + extra);
      if (approved > state.requestedAmount) throw new TpaRuleError('Total approved would be more than the total requested');
      return { to: 'approved', event: 'enhancement_approved', set: { approvedAmount: approved }, stamps: ['approved_at'], awaiting: false };
    }
    case 'submit_final': {
      const bill = needAmount(input, 'final bill amount');
      const gaps = missing(state, REQUIRED_FOR_FINAL);
      if (gaps.length) throw new TpaRuleError(`Tick these documents first: ${gaps.map((d) => DOCUMENT_LABELS[d]).join(', ')}`);
      return { to: 'final_submitted', event: 'final_submitted', set: { finalBillAmount: bill }, stamps: ['final_submitted_at'], awaiting: true };
    }
    case 'final_approve': {
      const amount = needAmount(input, 'final amount approved');
      const bill = state.finalBillAmount ?? 0;
      if (amount > bill) throw new TpaRuleError('Final approved amount is more than the final bill');
      const deductions = input.deductions !== undefined && input.deductions !== null ? money(Number(input.deductions)) : money(bill - amount);
      if (deductions < 0 || deductions > bill) throw new TpaRuleError('Deductions must be between 0 and the final bill');
      return { to: 'final_approved', event: 'final_approved', set: { finalApprovedAmount: amount, deductions, ...(input.reference?.trim() ? { payerReference: input.reference.trim() } : {}) }, stamps: ['final_approved_at'], awaiting: false };
    }
    case 'settle': {
      const amount = needAmount(input, 'amount received');
      const reference = (input.reference ?? '').trim();
      if (reference.length < 3) throw new TpaRuleError('Enter the payment reference (UTR / cheque number)');
      return { to: 'settled', event: amount < (state.finalApprovedAmount ?? state.approvedAmount) ? 'settled_short' : 'settled', set: { settledAmount: amount, settlementReference: reference }, stamps: ['settled_at'], awaiting: false };
    }
    case 'cancel':
      needNote(input, 'reason for cancelling');
      return { to: 'cancelled', event: 'cancelled', set: {}, stamps: [], awaiting: false };
  }
}

/** Minutes past the insurer's response limit, or 0 when not waiting / still in time. */
export function minutesOverdue(status: TpaStatus, awaitingSince: Date | string | null, now = Date.now()): number {
  const limit = RESPONSE_LIMIT_MINUTES[status];
  if (!limit || !awaitingSince) return 0;
  const waited = (now - new Date(awaitingSince).getTime()) / 60000;
  return waited > limit ? Math.floor(waited - limit) : 0;
}

/** What the patient pays at discharge: final bill minus what the insurer approved. */
export function patientShare(finalBill: number | null, finalApproved: number | null, approved: number): number | null {
  if (finalBill === null) return null;
  return money(Math.max(0, finalBill - (finalApproved ?? approved)));
}
