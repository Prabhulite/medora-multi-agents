import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isCovered, stayDay } from './packages.service.js';

const cover = { coveredHeads: ['bed', 'nursing', 'theatre', 'surgeon', 'consumables'], includedDays: 2 };
const line = (billHead: string | null, category: string, chargeDate: string, description = '', status = 'active') => ({ status, billHead, category, description, chargeDate });

test('stay day counts from the admission date', () => {
  assert.equal(stayDay('2026-12-01', '2026-12-01'), 0);
  assert.equal(stayDay('2026-12-03', '2026-12-01'), 2);
  assert.equal(stayDay('2027-01-01', '2026-12-31'), 1, 'Across the year end');
});

test('day-based heads are covered only for the included days', () => {
  assert.ok(isCovered(cover, line(null, 'room', '2026-12-01'), '2026-12-01'), 'Room on day 0 (head from category)');
  assert.ok(isCovered(cover, line('nursing', 'service', '2026-12-02'), '2026-12-01'));
  assert.ok(!isCovered(cover, line(null, 'room', '2026-12-03'), '2026-12-01'), 'Third day is beyond 2 included days');
});

test('other covered heads are covered on any day; uncovered heads never', () => {
  assert.ok(isCovered(cover, line('theatre', 'service', '2026-12-05'), '2026-12-01'));
  assert.ok(isCovered(cover, line(null, 'professional', '2026-12-02', 'Surgeon fee - Dr Rao'), '2026-12-01'), 'Head from description');
  assert.ok(!isCovered(cover, line('laboratory', 'service', '2026-12-01'), '2026-12-01'));
  assert.ok(!isCovered(cover, line(null, 'pharmacy', '2026-12-01'), '2026-12-01'));
});

test('the package line itself, cancelled and already-covered lines are left alone', () => {
  assert.ok(!isCovered({ ...cover, coveredHeads: [...cover.coveredHeads, 'package'] }, line('package', 'service', '2026-12-01'), '2026-12-01'));
  assert.ok(!isCovered(cover, line('theatre', 'service', '2026-12-01', '', 'cancelled'), '2026-12-01'));
  assert.ok(!isCovered(cover, line('theatre', 'service', '2026-12-01', '', 'in_package'), '2026-12-01'));
});
