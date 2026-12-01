import assert from 'node:assert/strict';
import type { CheckContext } from './context.js';

/** Report builder: datasets, detail and grouped reports with filters, totals, CSV export, saved reports, permissions. */
export default async function check(ctx: CheckContext) {
  const tag = Date.now().toString().slice(-6);
  const today = new Date().toISOString().slice(0, 10);
  const patient = await ctx.ok('POST', '/api/patients', { firstName: 'Report', lastName: `Builder${tag}`, gender: 'female', ageYears: 35, createVisit: false, contact: { mobileNumber: `94321${tag.slice(-5)}` } }, 201);
  const inv1 = await ctx.ok('POST', '/api/billing/invoices', { patientId: patient.id, items: [{ description: 'Consultation', quantity: 1, unitPrice: 500 }], discount: 0, tax: 0 }, 201);
  const inv2 = await ctx.ok('POST', '/api/billing/invoices', { patientId: patient.id, items: [{ description: 'Dressing', quantity: 2, unitPrice: 150 }], discount: 0, tax: 0 }, 201);

  const datasets = await ctx.ok('GET', '/api/report-builder/datasets');
  assert.ok(datasets.length >= 8, 'Super admin sees every dataset');
  const bills = datasets.find((d: { key: string }) => d.key === 'bills');
  assert.ok(bills.fields.some((f: { key: string; type: string }) => f.key === 'total' && f.type === 'money'));

  // Detail report for this patient: rows, money totals over all matches.
  const filters = [{ field: 'uhid', op: 'eq', value: patient.mrdNumber }];
  const detail = await ctx.ok('POST', '/api/report-builder/run', { dataset: 'bills', columns: ['invoice_number', 'patient', 'total', 'balance'], filters, from: today, to: today, sort: { key: 'c2', dir: 'asc' } });
  assert.deepEqual(detail.columns.map((c: { label: string }) => c.label), ['Bill no.', 'Patient', 'Total', 'Balance due']);
  assert.deepEqual(detail.rows.map((r: { c0: string }) => r.c0), [inv2.invoiceNumber, inv1.invoiceNumber], 'Sorted by total ascending');
  assert.equal(detail.totals.rows, 2);
  assert.equal(detail.totals.sums.c2, 800);

  // Grouped: count and sum by patient (one group).
  const grouped = await ctx.ok('POST', '/api/report-builder/run', { dataset: 'bills', groupBy: ['status'], aggregates: [{ fn: 'count' }, { fn: 'sum', field: 'total' }], filters });
  assert.equal(grouped.rows.reduce((s: number, r: { a0: number }) => s + r.a0, 0), 2);
  assert.equal(grouped.rows.reduce((s: number, r: { a1: number }) => s + r.a1, 0), 800);

  // Filters are values, never SQL.
  const injected = await ctx.ok('POST', '/api/report-builder/run', { dataset: 'bills', columns: ['invoice_number'], filters: [{ field: 'patient', op: 'contains', value: "x' OR '1'='1" }] });
  assert.equal(injected.rows.length, 0);
  assert.equal((await ctx.request('POST', '/api/report-builder/run', { dataset: 'bills', columns: ['invoice_number FROM users --'] })).status, 422);
  assert.equal((await ctx.request('POST', '/api/report-builder/run', { dataset: 'bills', groupBy: ['status'], aggregates: [{ fn: 'sum', field: 'patient' }] })).status, 422);

  // CSV export.
  const csv = await ctx.rawRequest('POST', '/api/report-builder/export', { dataset: 'bills', columns: ['invoice_number', 'total'], filters });
  assert.equal(csv.status, 200);
  assert.match(csv.contentType ?? '', /text\/csv/);
  assert.match(csv.disposition ?? '', /attachment; filename="medora-bills-report.csv"/);
  assert.ok(csv.text.includes('Bill no.,Total'));
  assert.ok(csv.text.includes(`${inv1.invoiceNumber},500`));

  // Other datasets run (empty or not) without SQL errors.
  for (const d of datasets) {
    const r = await ctx.request('POST', '/api/report-builder/run', { dataset: d.key, columns: d.defaultColumns, from: today, to: today });
    assert.equal(r.status, 200, `${d.key}: ${r.message}`);
    const g = await ctx.request('POST', '/api/report-builder/run', { dataset: d.key, groupBy: ['month'], aggregates: [{ fn: 'count' }] });
    assert.equal(g.status, 200, `${d.key} grouped: ${g.message}`);
  }

  // Saved reports.
  const saved = await ctx.ok('POST', '/api/report-builder/saved', { name: `Daily bills ${tag}`, isShared: true, definition: { dataset: 'bills', columns: ['invoice_number', 'total'], groupBy: [], aggregates: [], filters: [] } }, 201);
  assert.ok((await ctx.ok('GET', '/api/report-builder/saved')).some((r: { id: number; mine: boolean }) => r.id === saved.id && r.mine));
  assert.equal((await ctx.request('POST', '/api/report-builder/saved', { name: 'Broken', definition: { dataset: 'bills', columns: ['nope'] } })).status, 422);
  await ctx.ok('DELETE', `/api/report-builder/saved/${saved.id}`);
  assert.ok(!(await ctx.ok('GET', '/api/report-builder/saved')).some((r: { id: number }) => r.id === saved.id));

  ctx.asLimitedUser();
  assert.equal((await ctx.request('GET', '/api/report-builder/datasets')).status, 403);
  assert.equal((await ctx.request('POST', '/api/report-builder/run', { dataset: 'bills', columns: ['total'] })).status, 403);
  ctx.asAdmin();
}
