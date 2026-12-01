import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildReportQuery, DATASETS, toCsv, type ReportDefinition } from './report-datasets.js';

const def = (over: Partial<ReportDefinition>): ReportDefinition => ({ dataset: 'bills', columns: ['invoice_number', 'total'], groupBy: [], aggregates: [], filters: [], ...over });

test('every dataset field key is unique and every default column exists', () => {
  for (const ds of DATASETS) {
    const keys = ds.fields.map((f) => f.key);
    assert.equal(new Set(keys).size, keys.length, ds.key);
    for (const c of ds.defaultColumns) assert.ok(keys.includes(c), `${ds.key}.${c}`);
  }
});

test('detail report: chosen columns, date range and filters are bound as parameters', () => {
  const q = buildReportQuery(def({ from: '2026-11-01', to: '2026-11-30', filters: [{ field: 'status', op: 'eq', value: 'paid' }, { field: 'patient', op: 'contains', value: "50%_off' OR 1=1 --" }] }));
  assert.match(q.sql, /^SELECT i\.invoice_number AS c0, i\.total AS c1 FROM invoices i/);
  assert.deepEqual(q.params, ['2026-11-01 00:00:00', '2026-11-30', 'paid', "%50\\%\\_off' OR 1=1 --%"]);
  assert.ok(!q.sql.includes('OR 1=1'), 'Values never reach the SQL text');
  assert.match(q.sql, /LIMIT 1000$/);
  assert.match(q.totalsSql ?? '', /SUM\(i\.total\) AS c1/);
  assert.deepEqual(q.totalsColumns.map((c) => c.label), ['Total']);
});

test('unknown fields, datasets and bad values are refused (no identifier injection)', () => {
  assert.throws(() => buildReportQuery(def({ columns: ['invoice_number; DROP TABLE invoices'] })), /Unknown field/);
  assert.throws(() => buildReportQuery(def({ dataset: 'users' })), /Unknown dataset/);
  assert.throws(() => buildReportQuery(def({ filters: [{ field: 'i.total', op: 'eq', value: '1' }] })), /Unknown field/);
  assert.throws(() => buildReportQuery(def({ sort: { key: 'i.total; --', dir: 'desc' } })), /Sort by one of the report columns/);
  assert.throws(() => buildReportQuery(def({ from: '2026-13-45' })), /not valid/);
  assert.throws(() => buildReportQuery(def({ from: '2026-12-02', to: '2026-12-01' })), /after/);
  assert.throws(() => buildReportQuery(def({ filters: [{ field: 'total', op: 'gte', value: 'abc' }] })), /enter a number/);
  assert.throws(() => buildReportQuery(def({ columns: [] })), /at least one column/);
});

test('grouped report: group fields and calculations; only groupable fields, numeric sums', () => {
  const q = buildReportQuery(def({ dataset: 'payments', groupBy: ['method', 'month'], aggregates: [{ fn: 'count' }, { fn: 'sum', field: 'amount' }] }));
  assert.match(q.sql, /SELECT pay\.method AS g0, DATE_FORMAT\(pay\.paid_at, '%Y-%m'\) AS g1, COUNT\(\*\) AS a0, SUM\(pay\.amount\) AS a1 FROM payments pay/);
  assert.match(q.sql, /GROUP BY g0, g1 ORDER BY a0 DESC/);
  assert.deepEqual(q.columns.map((c) => c.label), ['Method', 'Payment Month', 'Count', 'Total amount']);
  assert.equal(q.totalsSql, null);
  assert.throws(() => buildReportQuery(def({ groupBy: ['invoice_number'] })), /Cannot group by/);
  assert.throws(() => buildReportQuery(def({ groupBy: ['status'], aggregates: [{ fn: 'sum', field: 'patient' }] })), /needs a number field/);
  assert.throws(() => buildReportQuery(def({ groupBy: ['status', 'month', 'billed_by'] })), /at most two/);
  assert.match(buildReportQuery(def({ groupBy: ['status'] })).sql, /COUNT\(\*\) AS a0/, 'Count by default');
});

test('limit is capped', () => {
  assert.match(buildReportQuery(def({ limit: 999999 })).sql, /LIMIT 5000$/);
});

test('CSV: Excel-safe (BOM, quoting, formula cells neutralised, numbers kept)', () => {
  const csv = toCsv([{ key: 'c0', label: 'Name', type: 'text' }, { key: 'c1', label: 'Total', type: 'money' }], [{ c0: '=HYPERLINK("x")', c1: '-120.50' }, { c0: 'Rao, K "Jr"', c1: 300 }]);
  assert.ok(csv.startsWith('﻿Name,Total\r\n'));
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")",-120.50`));
  assert.ok(csv.includes('"Rao, K ""Jr""",300'));
});
