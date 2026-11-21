import assert from 'node:assert/strict';
import type { CheckContext } from './context.js';

const BASE = '/api/queue-tokens';

export default async function check(ctx: CheckContext) {
  const suffix = Date.now().toString(36).toUpperCase();
  const pharmacyCode = `QT-PH-${suffix}`;
  const cashierCode = `QT-CA-${suffix}`;

  // Permission guard
  ctx.asLimitedUser();
  assert.equal((await ctx.request('GET', `${BASE}/service-points`)).status, 403);
  assert.equal((await ctx.request('POST', `${BASE}/tokens`, { servicePointId: 1 })).status, 403);
  ctx.asAdmin();

  // Configuration
  const pharmacy = await ctx.ok('POST', `${BASE}/service-points`, { code: pharmacyCode, name: 'QT Pharmacy', kind: 'pharmacy', tokenPrefix: 'QP', counters: ['Counter 1', 'Counter 2'] }, 201);
  assert.equal(pharmacy.counters.length, 2);
  assert.equal((await ctx.request('POST', `${BASE}/service-points`, { code: pharmacyCode, name: 'Duplicate', kind: 'pharmacy', tokenPrefix: 'QX' })).status, 409);
  assert.equal((await ctx.request('POST', `${BASE}/service-points`, { code: `QT-BAD-${suffix}`, name: 'Bad kind', kind: 'canteen', tokenPrefix: 'QB' })).status, 422);
  const cashier = await ctx.ok('POST', `${BASE}/service-points`, { code: cashierCode, name: 'QT Cashier', kind: 'cashier', tokenPrefix: 'QC' }, 201);
  const cashierCounter = await ctx.ok('POST', `${BASE}/service-points/${cashier.id}/counters`, { name: 'Cash 1' }, 201);
  assert.equal((await ctx.request('POST', `${BASE}/service-points/${cashier.id}/counters`, { name: 'Cash 1' })).status, 409);
  const [counter1, counter2] = pharmacy.counters as Array<{ id: number; name: string }>;

  // Issue tokens: daily sequence per service point
  const t1 = await ctx.ok('POST', `${BASE}/tokens`, { servicePointId: pharmacy.id, patientId: 1, referenceType: 'prescription', referenceId: 'QT-RX-1' }, 201);
  const t2 = await ctx.ok('POST', `${BASE}/tokens`, { servicePointId: pharmacy.id, patientId: 2, priority: 'priority' }, 201);
  const t3 = await ctx.ok('POST', `${BASE}/tokens`, { servicePointId: pharmacy.id }, 201);
  assert.equal(t1.tokenNumber, 'QP001');
  assert.equal(t2.tokenNumber, 'QP002');
  assert.equal(t3.sequenceNo, 3);
  assert.equal(t1.status, 'waiting');
  assert.equal(t1.patient.id, 1);
  assert.equal((await ctx.request('POST', `${BASE}/tokens`, { servicePointId: pharmacy.id, patientId: 99999999 })).status, 422);
  assert.equal((await ctx.request('POST', `${BASE}/tokens`, { servicePointId: pharmacy.id, priority: 'urgent' })).status, 422);

  // Call next: priority first, then FIFO; two counters never get the same token
  const [c1, c2] = await Promise.all([
    ctx.ok('POST', `${BASE}/counters/${counter1.id}/call-next`, {}),
    ctx.ok('POST', `${BASE}/counters/${counter2.id}/call-next`, {}),
  ]);
  // Either counter may win the service-point lock; the first two tokens must be distinct.
  assert.deepEqual(new Set([c1.id, c2.id]), new Set([t2.id, t1.id]));
  // Normalize the assigned counters for the state-transition checks below.
  const priorityCounter = c1.id === t2.id ? counter1 : counter2;
  const normalCounter = c1.id === t1.id ? counter1 : counter2;
  assert.equal((await ctx.request('POST', `${BASE}/tokens/${t3.id}/call`, { counterId: priorityCounter.id })).status, 409);
  /* Both requests above are deliberately concurrent. */
  assert.equal(c1.status, 'called');
  assert.notEqual(c1.id, c2.id);
  // Counter busy -> conflict
  assert.equal((await ctx.request('POST', `${BASE}/counters/${counter1.id}/call-next`, {})).status, 409);

  // Recall, start, complete; completing twice is a state conflict
  assert.equal((await ctx.ok('POST', `${BASE}/tokens/${t2.id}/recall`)).callCount, 2);
  assert.equal((await ctx.ok('POST', `${BASE}/tokens/${t2.id}/start`)).status, 'serving');
  assert.equal((await ctx.ok('POST', `${BASE}/tokens/${t2.id}/complete`)).status, 'completed');
  assert.equal((await ctx.request('POST', `${BASE}/tokens/${t2.id}/complete`)).status, 409);

  // Skip then requeue
  assert.equal((await ctx.ok('POST', `${BASE}/tokens/${t1.id}/skip`)).status, 'skipped');
  assert.equal((await ctx.request('POST', `${BASE}/tokens/${t1.id}/recall`)).status, 409);
  assert.equal((await ctx.ok('POST', `${BASE}/tokens/${t1.id}/requeue`)).status, 'waiting');

  // Display board
  const board = await ctx.ok('GET', `${BASE}/display/${pharmacyCode}`);
  assert.equal(board.servicePoint.code, pharmacyCode);
  assert.equal(board.nowServing.length, 2);
  assert.equal(board.waitingCount, 2);
  assert.deepEqual(board.waiting.map((w: { id: number }) => w.id), [t1.id, t3.id]);
  assert.equal((await ctx.request('GET', `${BASE}/display/QT-NOPE-${suffix}`)).status, 404);

  // FIFO next, then transfer to cashier keeps the link
  const c3 = await ctx.ok('POST', `${BASE}/counters/${priorityCounter.id}/call-next`, {});
  assert.equal(c3.id, t1.id);
  assert.equal((await ctx.request('POST', `${BASE}/tokens/${t1.id}/transfer`, { servicePointId: pharmacy.id })).status, 422);
  const transfer = await ctx.ok('POST', `${BASE}/tokens/${t1.id}/transfer`, { servicePointId: cashier.id }, 201);
  assert.equal(transfer.source.status, 'completed');
  assert.equal(transfer.token.tokenNumber, 'QC001');
  assert.equal(transfer.token.transferredFromTokenId, t1.id);
  assert.equal(transfer.token.patientId, 1);
  assert.equal(transfer.token.referenceId, 'QT-RX-1');
  assert.equal((await ctx.ok('GET', `${BASE}/tokens/${t1.id}`)).transfers[0].id, transfer.token.id);
  const cashCall = await ctx.ok('POST', `${BASE}/counters/${cashierCounter.id}/call-next`, {});
  assert.equal(cashCall.id, transfer.token.id);
  assert.equal((await ctx.ok('POST', `${BASE}/tokens/${cashCall.id}/complete`)).status, 'completed');

  // Cancellation requires a reason
  assert.equal((await ctx.request('POST', `${BASE}/tokens/${t3.id}/cancel`, {})).status, 422);
  const cancelled = await ctx.ok('POST', `${BASE}/tokens/${t3.id}/cancel`, { reason: 'Patient left' });
  assert.equal(cancelled.status, 'cancelled');
  assert.equal((await ctx.request('POST', `${BASE}/tokens/${t3.id}/cancel`, { reason: 'Again' })).status, 409);
  // Nothing waiting now
  assert.equal(await ctx.ok('POST', `${BASE}/counters/${normalCounter.id}/call-next`, { completeCurrent: true }), null);

  // Lists and reports
  const list = await ctx.ok('GET', `${BASE}/tokens?servicePointId=${pharmacy.id}`);
  assert.equal(list.length, 3);
  assert.equal((await ctx.ok('GET', `${BASE}/tokens?search=QT-RX-1`)).some((t: { id: number }) => t.id === t1.id), true);
  const report = await ctx.ok('GET', `${BASE}/reports/daily?from=2000-01-01&to=2100-12-31&servicePointId=${pharmacy.id}`);
  assert.equal(report.byServicePoint.length, 1);
  assert.equal(report.byServicePoint[0].issued, 3);
  assert.equal(report.byServicePoint[0].completed, 2);
  assert.equal(report.byServicePoint[0].cancelled, 1);
  assert.equal(typeof report.byServicePoint[0].avgWaitMinutes, 'number');
  assert.equal((await ctx.request('GET', `${BASE}/reports/daily?from=2026-02-01&to=2026-01-01`)).status, 422);

  // Deactivating a point with no open tokens works
  assert.equal((await ctx.ok('PATCH', `${BASE}/service-points/${cashier.id}`, { isActive: false })).isActive, false);
}
