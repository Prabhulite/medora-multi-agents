import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allowedActions, minutesOverdue, patientShare, transition, TpaRuleError, type TpaCaseState } from './tpa-workflow.js';

const base: TpaCaseState = { status: 'draft', requestedAmount: 80000, approvedAmount: 0, finalBillAmount: null, finalSubmittedAt: null, documentsReceived: ['id_proof', 'policy_card', 'pre_auth_form'] };

test('submit needs an amount and the three pre-auth documents', () => {
  assert.equal(transition(base, { action: 'submit' }).to, 'submitted');
  assert.throws(() => transition({ ...base, requestedAmount: 0 }, { action: 'submit' }), /amount requested/);
  assert.throws(() => transition({ ...base, documentsReceived: ['id_proof'] }, { action: 'submit' }), /Policy \/ e-card, Pre-authorisation form/);
});

test('approval: full or partial, never more than requested', () => {
  const s = { ...base, status: 'submitted' as const };
  assert.equal(transition(s, { action: 'approve', amount: 80000 }).event, 'approved');
  const partial = transition(s, { action: 'approve', amount: 50000, reference: 'CL-991' });
  assert.equal(partial.event, 'partially_approved');
  assert.deepEqual(partial.set, { approvedAmount: 50000, payerReference: 'CL-991' });
  assert.throws(() => transition(s, { action: 'approve', amount: 90000 }), /more than the amount requested/);
  assert.throws(() => transition(s, { action: 'approve' }), /amount approved/);
});

test('queries go back to the right stage when answered', () => {
  const pre = { ...base, status: 'query' as const };
  assert.equal(transition(pre, { action: 'answer_query', note: 'Sent MRI report' }).to, 'submitted');
  assert.equal(transition({ ...pre, approvedAmount: 50000 }, { action: 'answer_query', note: 'Sent notes' }).to, 'enhancement_requested');
  assert.equal(transition({ ...pre, approvedAmount: 50000, finalSubmittedAt: new Date() }, { action: 'answer_query', note: 'Sent bill' }).to, 'final_submitted');
  assert.throws(() => transition(pre, { action: 'answer_query' }), /reply/);
  assert.ok(!allowedActions('query', true).includes('approve'), 'Final-stage query cannot be pre-approved');
  assert.ok(!allowedActions('query', false).includes('final_approve'));
});

test('enhancement adds to requested and approved; refusal keeps the earlier approval', () => {
  const approved = { ...base, status: 'approved' as const, approvedAmount: 50000 };
  const asked = transition(approved, { action: 'request_enhancement', amount: 30000 });
  assert.equal(asked.set.requestedAmount, 110000);
  const pending = { ...approved, status: 'enhancement_requested' as const, requestedAmount: 110000 };
  assert.equal(transition(pending, { action: 'approve_enhancement', amount: 25000 }).set.approvedAmount, 75000);
  assert.throws(() => transition(pending, { action: 'approve_enhancement', amount: 70000 }), /more than the total requested/);
  const refused = transition(pending, { action: 'deny', note: 'Not medically necessary' });
  assert.equal(refused.to, 'approved');
  assert.equal(refused.event, 'enhancement_denied');
  assert.equal(transition({ ...base, status: 'submitted' }, { action: 'deny', note: 'Pre-existing disease' }).to, 'denied');
});

test('final bill needs discharge documents; final approval works out deductions', () => {
  const approved: TpaCaseState = { ...base, status: 'approved', approvedAmount: 75000 };
  assert.throws(() => transition(approved, { action: 'submit_final', amount: 92000 }), /Discharge summary, Final bill/);
  const docs: TpaCaseState = { ...approved, documentsReceived: [...approved.documentsReceived, 'discharge_summary', 'final_bill'] };
  assert.equal(transition(docs, { action: 'submit_final', amount: 92000 }).set.finalBillAmount, 92000);
  const final: TpaCaseState = { ...docs, status: 'final_submitted', finalBillAmount: 92000, finalSubmittedAt: new Date() };
  const done = transition(final, { action: 'final_approve', amount: 84500 });
  assert.equal(done.set.deductions, 7500);
  assert.throws(() => transition(final, { action: 'final_approve', amount: 95000 }), /more than the final bill/);
  assert.equal(patientShare(92000, 84500, 75000), 7500);
  assert.equal(patientShare(null, null, 75000), null);
});

test('settlement needs a payment reference; settled and cancelled cases are closed', () => {
  const s: TpaCaseState = { ...base, status: 'final_approved', finalBillAmount: 92000, finalApprovedAmount: 84500 };
  assert.throws(() => transition(s, { action: 'settle', amount: 84500 }), /payment reference/);
  assert.equal(transition(s, { action: 'settle', amount: 84500, reference: 'UTR123456' }).event, 'settled', 'Full approved amount received');
  assert.equal(transition(s, { action: 'settle', amount: 80000, reference: 'UTR123457' }).event, 'settled_short', 'Insurer paid less than it approved');
  assert.deepEqual(allowedActions('settled', true), []);
  assert.deepEqual(allowedActions('cancelled', false), []);
  assert.throws(() => transition({ ...s, status: 'settled' }, { action: 'cancel', note: 'x' }), TpaRuleError);
  assert.throws(() => transition(base, { action: 'approve', amount: 1 }), /Cannot approve a case that is draft/);
});

test('insurer response limits: 1 hour for pre-auth, 3 hours for final approval', () => {
  const now = Date.parse('2026-12-01T12:00:00Z');
  assert.equal(minutesOverdue('submitted', '2026-12-01T11:30:00Z', now), 0);
  assert.equal(minutesOverdue('submitted', '2026-12-01T10:30:00Z', now), 30);
  assert.equal(minutesOverdue('final_submitted', '2026-12-01T10:30:00Z', now), 0);
  assert.equal(minutesOverdue('final_submitted', '2026-12-01T08:00:00Z', now), 60);
  assert.equal(minutesOverdue('approved', '2026-12-01T01:00:00Z', now), 0, 'Not waiting on the insurer');
});
