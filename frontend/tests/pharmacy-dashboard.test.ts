import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { directPharmacyBillSchema, inventoryWorklistSchema } from '../../backend/src/modules/pharmacy/validators/inventory.validators.ts';
import { pharmacyAlerts } from '../src/features/pharmacy/dashboardAlerts.ts';
import { addShortcut, toggleHiddenShortcut } from '../src/features/pharmacy/shortcutPreferences.ts';
import { selectScannedBatch } from '../src/features/pharmacy/billingScan.ts';
import { readBillingDraft, writeBillingDraft } from '../src/features/pharmacy/billingDraftStorage.ts';
import { highlightMatches } from '../src/features/pharmacy/highlightMatches.ts';

test('dashboard alert links match the inventory worklist filters', () => {
  assert.deepEqual(pharmacyAlerts.map(({ key, filter }) => [key, filter]), [
    ['lowStock', 'low-stock'], ['expired', 'expired-stock'],
    ['expiring', 'expiring-stock'], ['quarantined', 'quarantined-stock'],
  ]);
});

test('shortcut preferences hide and restore actions independently', () => {
  const hidden = toggleHiddenShortcut(['stock'], 'low');
  assert.deepEqual(hidden, ['stock', 'low']);
  assert.deepEqual(toggleHiddenShortcut(hidden, 'stock'), ['low']);
});

test('adding a shortcut restores a hidden one and does not duplicate it', () => {
  assert.deepEqual(addShortcut(['history'], ['history', 'low'], 'history'), { added: ['history'], hidden: ['low'] });
  assert.deepEqual(addShortcut([], ['low'], 'expired'), { added: ['expired'], hidden: ['low'] });
});

test('dashboard inventory request satisfies backend pagination validation', () => {
  const source = readFileSync(new URL('../src/features/pharmacy/PharmacyDashboardPage.tsx', import.meta.url), 'utf8');
  const match = source.match(/inventoryWorklist\((\d+),\s*(\d+),/);
  assert.ok(match, 'dashboard should request an inventory worklist');
  assert.equal(inventoryWorklistSchema.safeParse({ page: match[1], pageSize: match[2] }).success, true);
});

test('direct pharmacy bills require a patient, positive quantities and unique batches', () => {
  const valid = { patientId: 1, items: [{ batchId: 1, quantity: 2 }], method: 'cash', amountReceived: 0 };
  assert.equal(directPharmacyBillSchema.safeParse(valid).success, true);
  assert.equal(directPharmacyBillSchema.safeParse({ ...valid, patientId: 0 }).success, false);
  assert.equal(directPharmacyBillSchema.safeParse({ ...valid, items: [{ batchId: 1, quantity: 0 }] }).success, false);
  assert.equal(directPharmacyBillSchema.safeParse({ ...valid, items: [valid.items[0], valid.items[0]] }).success, false);
  assert.equal(directPharmacyBillSchema.safeParse({ ...valid, method: 'credit', amountReceived: 5 }).success, false);
  assert.equal(directPharmacyBillSchema.safeParse({ ...valid, items: [{ medicationId: 3, quantity: 2, unitPrice: 5 }] }).success, true);
  assert.equal(directPharmacyBillSchema.safeParse({ ...valid, items: [{ medicationId: 3, quantity: 2, unitPrice: 0 }] }).success, false);
});

test('scanning selects the earliest usable batch and refuses ambiguous matches', () => {
  const batch = { id: 1, medicationId: 1, medicationCode: 'M1', barcode: '123', expiryDate: '2027-03-01', quantity: 3, isQuarantined: false };
  assert.equal(selectScannedBatch([batch, { ...batch, id: 2, expiryDate: '2027-01-01' }, { ...batch, id: 3, expiryDate: '2026-01-01' }], '123', '2026-12-02')?.id, 2);
  assert.equal(selectScannedBatch([batch, { ...batch, id: 4, medicationId: 2 }], '123', '2026-12-02'), null);
  assert.equal(selectScannedBatch([{ ...batch, isQuarantined: true }], 'M1', '2026-12-02'), null);
});

test('held billing drafts stay separate by user and tab and handle unavailable storage', () => {
  const values = new Map<string, string>();
  const store = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  writeBillingDraft(store, 'user1.tab1', { patientId: 10, lines: [1] });
  writeBillingDraft(store, 'user1.tab2', { patientId: 20, lines: [2] });
  assert.deepEqual(readBillingDraft(store, 'user1.tab1'), { patientId: 10, lines: [1] });
  assert.deepEqual(readBillingDraft(store, 'user1.tab2'), { patientId: 20, lines: [2] });
  assert.deepEqual(readBillingDraft(store, 'user2.tab1'), {});
  assert.equal(writeBillingDraft({ ...store, setItem: () => { throw new Error('unavailable'); } }, 'test', {}), false);
});

test('medicine search highlights all case-insensitive literal matches', () => {
  assert.deepEqual(highlightMatches('Dextrose and DExtrose', 'de'), [{ text: 'De', match: true }, { text: 'xtrose and ', match: false }, { text: 'DE', match: true }, { text: 'xtrose', match: false }]);
  assert.deepEqual(highlightMatches('A+B tablet', '+'), [{ text: 'A', match: false }, { text: '+', match: true }, { text: 'B tablet', match: false }]);
  assert.deepEqual(highlightMatches('Medicine', '  '), [{ text: 'Medicine', match: false }]);
});
