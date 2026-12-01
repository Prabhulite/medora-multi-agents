// Run with: npm test   (Node's built-in test runner; Node 23.6+ runs TypeScript directly)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gstSummary, splitGst } from '../src/lib/gst.ts';
import { groupInstructions, splitInstructions } from '../src/lib/rxInstructions.ts';

test('GST is taken out of an inclusive price', () => {
  assert.deepEqual(splitGst(100, 18), { taxable: 84.75, gst: 15.25 });
  assert.deepEqual(splitGst(14, 5), { taxable: 13.33, gst: 0.67 });
  assert.deepEqual(splitGst(500, null), { taxable: 500, gst: 0 });
  assert.deepEqual(splitGst(500, 0), { taxable: 500, gst: 0 });
});

test('GST summary groups taxable lines by rate and skips exempt ones', () => {
  const rows = gstSummary([{ amount: 14, gstRate: 5 }, { amount: 108, gstRate: 5 }, { amount: 100, gstRate: 18 }, { amount: 1000, gstRate: null }]);
  assert.deepEqual(rows.map((r) => r.rate), [5, 18]);
  assert.equal(rows[0].taxable + rows[0].gst, 122);
  assert.deepEqual(gstSummary([{ amount: 1000, gstRate: 0 }]), []);
});

test('doctor-portal instructions are split into diagnosis, own text and notes', () => {
  const s = splitInstructions('Diagnosis: CABG x 3 | Morning/After Food | For cholesterol | Notes: No smoking');
  assert.deepEqual(s, { diagnosis: 'CABG x 3', notes: 'No smoking', own: 'Morning/After Food · For cholesterol' });
  assert.deepEqual(splitInstructions(null), { diagnosis: '', notes: '', own: '' });
  assert.equal(splitInstructions('After food. Take with milk').own, 'After food. Take with milk');
});

test('shared diagnosis and notes are shown once; differing ones stay on their line', () => {
  const same = groupInstructions(['Diagnosis: MI | Morning | Notes: Walk daily', 'Diagnosis: MI | Night | Notes: Walk daily']);
  assert.equal(same.diagnosis, 'MI');
  assert.equal(same.notes, 'Walk daily');
  assert.deepEqual(same.perLine, ['Morning', 'Night']);
  const mixed = groupInstructions(['Diagnosis: MI | Morning', 'After food']);
  assert.equal(mixed.diagnosis, '');
  assert.deepEqual(mixed.perLine, ['Diagnosis: MI · Morning', 'After food']);
});
