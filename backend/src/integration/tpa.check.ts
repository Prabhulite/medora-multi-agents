import assert from 'node:assert/strict';
import type { CheckContext } from './context.js';

/** Cashless TPA case from pre-authorisation to settlement, with queries, enhancement, documents and dashboard. */
export default async function check(ctx: CheckContext) {
  const tag = Date.now().toString().slice(-6);
  const insurer = await ctx.ok('POST', '/api/credit-companies/companies', { code: `TPAINS${tag}`, name: `Star Health ${tag}`, companyType: 'insurer' }, 201);
  const patient = await ctx.ok('POST', '/api/patients', { firstName: 'Cashless', lastName: `Patient${tag}`, gender: 'male', ageYears: 48, createVisit: false, contact: { mobileNumber: `96543${tag.slice(-5)}` } }, 201);
  const ward = await ctx.ok('POST', '/api/inpatient/wards', { code: `TPW${tag}`, name: `TPA ward ${tag}`, wardType: 'general', floor: 2 }, 201);
  const [bed] = await ctx.ok('POST', `/api/inpatient/wards/${ward.id}/beds`, { numbers: [`TP-${tag}`] }, 201);
  const admission = await ctx.ok('POST', '/api/inpatient/admissions', { patientId: patient.id, bedId: bed.id }, 201);

  const created = await ctx.ok('POST', '/api/tpa/cases', { patientId: patient.id, admissionId: admission.id, companyId: insurer.id, tpaName: 'Medi Assist', policyNumber: `POL-${tag}`, memberNumber: 'M-01', diagnosis: 'Acute appendicitis', plannedTreatment: 'Laparoscopic appendicectomy', estimatedAmount: 80000 }, 201);
  assert.equal(created.status, 'draft');
  assert.match(created.caseNumber, /^PA/);
  assert.equal(created.requestedAmount, 80000, 'Requested defaults to the estimate');
  assert.equal(created.documents.length, 8);
  assert.deepEqual(created.allowedActions, ['submit', 'cancel']);
  assert.equal((await ctx.request('POST', '/api/tpa/cases', { patientId: patient.id, admissionId: admission.id, companyId: insurer.id, policyNumber: 'X1', diagnosis: 'Dup' })).status, 409, 'One open case per admission');
  const id = created.id;
  const act = (body: Record<string, unknown>) => ctx.request('POST', `/api/tpa/cases/${id}/actions`, body);
  const doc = (type: string, received = true) => ctx.ok('PUT', `/api/tpa/cases/${id}/documents/${type}`, { received });

  // Documents gate the submission.
  const blocked = await act({ action: 'submit' });
  assert.equal(blocked.status, 422);
  assert.match(blocked.message ?? '', /Patient ID proof/);
  for (const t of ['id_proof', 'policy_card', 'pre_auth_form']) await doc(t);
  const submitted = await act({ action: 'submit' });
  assert.equal(submitted.status, 200, submitted.message);
  assert.equal(submitted.data.status, 'submitted');
  assert.ok(submitted.data.awaitingSince, 'Response clock started');
  assert.equal((await ctx.request('PATCH', `/api/tpa/cases/${id}`, { requestedAmount: 99000 })).status, 409, 'Amounts fixed after submitting');

  // Query and reply, then partial approval.
  assert.equal((await act({ action: 'raise_query', note: 'Send USG abdomen report' })).data.status, 'query');
  assert.equal((await act({ action: 'answer_query', note: 'USG report sent' })).data.status, 'submitted');
  assert.equal((await act({ action: 'approve', amount: 90000 })).status, 422, 'Not more than requested');
  const approved = (await act({ action: 'approve', amount: 60000, reference: 'CLM-77' })).data;
  assert.equal(approved.status, 'approved');
  assert.equal(approved.approvedAmount, 60000);
  assert.equal(approved.payerReference, 'CLM-77');
  assert.equal(approved.awaitingSince, null);

  // Enhancement: asked 30k, got 20k.
  assert.equal((await act({ action: 'request_enhancement', amount: 30000, note: 'Stay extended by 2 days' })).data.requestedAmount, 110000);
  assert.equal((await act({ action: 'approve_enhancement', amount: 20000 })).data.approvedAmount, 80000);

  // Final bill needs discharge documents; final approval with deductions; patient pays the difference.
  assert.equal((await act({ action: 'submit_final', amount: 95000 })).status, 422);
  await doc('discharge_summary'); await doc('final_bill');
  assert.equal((await act({ action: 'submit_final', amount: 95000 })).data.status, 'final_submitted');
  const finalOk = (await act({ action: 'final_approve', amount: 86000 })).data;
  assert.equal(finalOk.status, 'final_approved');
  assert.equal(finalOk.deductions, 9000);
  assert.equal(finalOk.patientShare, 9000);

  // Dashboard shows the receivable in the 0–30 day bucket for this insurer.
  const dash = await ctx.ok('GET', '/api/tpa/dashboard');
  const row = dash.ageing.find((a: { companyId: number }) => a.companyId === insurer.id);
  assert.equal(row?.d0_30, 86000);
  assert.ok(dash.receivable >= 86000);
  assert.ok(dash.averageApprovalMinutes !== null);

  // Settlement needs a payment reference; then the case is closed.
  assert.equal((await act({ action: 'settle', amount: 86000 })).status, 422);
  const settled = (await act({ action: 'settle', amount: 86000, reference: 'UTR998877' })).data;
  assert.equal(settled.status, 'settled');
  assert.deepEqual(settled.allowedActions, []);
  assert.equal((await act({ action: 'cancel', note: 'oops' })).status, 422, 'Settled case cannot be cancelled');
  assert.equal((await ctx.request('PUT', `/api/tpa/cases/${id}/documents/consent_form`, { received: true })).status, 409);

  // Timeline has every step in order.
  const detail = await ctx.ok('GET', `/api/tpa/cases/${id}`);
  assert.deepEqual(detail.events.map((e: { type: string }) => e.type), ['created', 'submitted', 'query_raised', 'query_answered', 'partially_approved', 'enhancement_requested', 'enhancement_approved', 'final_submitted', 'final_approved', 'settled']);
  assert.ok(detail.events.some((e: { note: string | null }) => e.note?.includes('UTR998877')));

  // A denied pre-auth, and a cancelled draft.
  const second = await ctx.ok('POST', '/api/tpa/cases', { patientId: patient.id, companyId: insurer.id, policyNumber: `POL2-${tag}`, diagnosis: 'Knee replacement', requestedAmount: 250000 }, 201);
  for (const t of ['id_proof', 'policy_card', 'pre_auth_form']) await ctx.ok('PUT', `/api/tpa/cases/${second.id}/documents/${t}`, { received: true });
  await ctx.ok('POST', `/api/tpa/cases/${second.id}/actions`, { action: 'submit' });
  assert.equal((await ctx.ok('POST', `/api/tpa/cases/${second.id}/actions`, { action: 'deny', note: 'Waiting period not completed' })).status, 'denied');
  const third = await ctx.ok('POST', '/api/tpa/cases', { patientId: patient.id, companyId: insurer.id, policyNumber: `POL3-${tag}`, diagnosis: 'Cataract' }, 201);
  assert.equal((await ctx.ok('POST', `/api/tpa/cases/${third.id}/actions`, { action: 'cancel', note: 'Patient chose to pay cash' })).status, 'cancelled');

  // Lists and permissions.
  const mine = await ctx.ok('GET', `/api/tpa/cases?patientId=${patient.id}`);
  assert.equal(mine.length, 3);
  assert.equal((await ctx.ok('GET', `/api/tpa/cases?patientId=${patient.id}&open=1`)).length, 0);
  assert.equal((await ctx.ok('GET', `/api/tpa/cases?search=POL2-${tag}`)).length, 1);
  ctx.asLimitedUser();
  assert.equal((await ctx.request('GET', '/api/tpa/cases')).status, 403);
  assert.equal((await ctx.request('POST', `/api/tpa/cases/${id}/actions`, { action: 'cancel', note: 'x' })).status, 403);
  ctx.asAdmin();
}
