import assert from 'node:assert/strict';
import type { CheckContext } from './context.js';

const BASE = '/api/referral-partners';

export default async function check(ctx: CheckContext) {
  ctx.asAdmin();
  const suffix = Date.now().toString(36).toUpperCase();
  const code = `REFP-IT-${suffix}`;
  const labCode = `REFP-IT-LAB-${suffix}`;
  await ctx.dataSource.query('INSERT INTO laboratory_tests (test_code, test_name, category, price, is_active) VALUES (?, ?, ?, 150.00, 1)', [labCode, 'Referral partner integration test', 'Integration']);
  const [{ id: labTestId }] = await ctx.dataSource.query('SELECT id FROM laboratory_tests WHERE test_code = ?', [labCode]);

  // Partner master
  const partner = await ctx.ok('POST', `${BASE}/partners`, { partnerType: 'collecting_centre', code, name: 'Integration collecting centre', phone: '0110000000', creditLimit: 1000, commissionPercent: 10 }, 201);
  assert.equal(partner.creditLimit, 1000);
  assert.equal(partner.balance, 0);
  assert.equal((await ctx.request('POST', `${BASE}/partners`, { partnerType: 'collecting_centre', code, name: 'Duplicate' })).status, 409);
  assert.equal((await ctx.request('POST', `${BASE}/partners`, { partnerType: 'agency', code: `${code}-X`, name: 'Bad commission', commissionPercent: 150 })).status, 422);
  assert.equal((await ctx.request('POST', `${BASE}/partners`, { partnerType: 'agency', code: `${code}-Y`, name: 'Bad money', creditLimit: 10.555 })).status, 422);

  // Reference book
  const book = await ctx.ok('POST', `${BASE}/reference-books`, { partnerId: partner.id, bookNumber: `B-${suffix}`, startNumber: 1, endNumber: 10 }, 201);
  assert.equal(book.leaves, 10);
  assert.equal((await ctx.request('POST', `${BASE}/reference-books`, { partnerId: partner.id, bookNumber: `B2-${suffix}`, startNumber: 5, endNumber: 3 })).status, 422);

  // Bills
  assert.equal((await ctx.request('POST', `${BASE}/bills`, { partnerId: partner.id, patientName: 'Referred Patient', lines: [{ lineType: 'manual', description: 'Home collection', unitPrice: 50 }] })).status, 422, 'collecting centre bill needs a reference number');
  const bill1 = await ctx.ok('POST', `${BASE}/bills`, {
    partnerId: partner.id, patientName: 'Referred Patient One', referenceBookId: book.id, referenceNumber: 1,
    lines: [{ lineType: 'lab_test', labTestId: Number(labTestId), quantity: 2 }, { lineType: 'manual', description: 'Sample transport', unitPrice: 200 }],
  }, 201);
  assert.equal(bill1.grossTotal, 500);
  assert.equal(bill1.commissionAmount, 50);
  assert.equal(bill1.lines.length, 2);
  assert.equal((await ctx.request('POST', `${BASE}/bills`, { partnerId: partner.id, patientId: 1, referenceBookId: book.id, referenceNumber: 1, lines: [{ lineType: 'manual', description: 'Dup', unitPrice: 10 }] })).status, 409, 'reference number reused');
  assert.equal((await ctx.request('POST', `${BASE}/bills`, { partnerId: partner.id, patientId: 1, referenceBookId: book.id, referenceNumber: 2, lines: [{ lineType: 'manual', description: 'Large panel', unitPrice: 600 }] })).status, 409, 'credit limit exceeded');

  // Deposit lets the next bill fit under the limit
  const deposit = await ctx.ok('POST', `${BASE}/deposits`, { partnerId: partner.id, amount: 400, paymentMethod: 'cash' }, 201);
  assert.equal(deposit.kind, 'deposit');
  assert.equal((await ctx.ok('GET', `${BASE}/partners/${partner.id}`)).balance, 100);
  const bill2 = await ctx.ok('POST', `${BASE}/bills`, { partnerId: partner.id, patientId: 1, referenceBookId: book.id, referenceNumber: 2, lines: [{ lineType: 'manual', description: 'Large panel', unitPrice: 600 }] }, 201);
  assert.equal((await ctx.ok('GET', `${BASE}/partners/${partner.id}`)).balance, 700);

  // Refund one line, cancel the other bill
  const labLine = bill1.lines.find((l: { lineType: string }) => l.lineType === 'lab_test');
  const refunded = await ctx.ok('POST', `${BASE}/bills/${bill1.id}/refund`, { lineIds: [labLine.id], reason: 'Sample rejected' });
  assert.equal(refunded.refundedAmount, 300);
  assert.equal(refunded.commissionAmount, 20);
  assert.equal(refunded.status, 'active');
  const cancelled = await ctx.ok('POST', `${BASE}/bills/${bill2.id}/cancel`, { reason: 'Entered in error' });
  assert.equal(cancelled.status, 'cancelled');
  assert.equal((await ctx.request('POST', `${BASE}/bills/${bill2.id}/cancel`, { reason: 'Again' })).status, 409);
  assert.equal((await ctx.request('POST', `${BASE}/bills/${bill2.id}/cancel`, {})).status, 422);
  assert.equal((await ctx.ok('GET', `${BASE}/partners/${partner.id}`)).balance, -200);

  // Notes and payment to partner
  await ctx.ok('POST', `${BASE}/credit-notes`, { partnerId: partner.id, amount: 50, reason: 'Goodwill adjustment' }, 201);
  const debitNote = await ctx.ok('POST', `${BASE}/debit-notes`, { partnerId: partner.id, amount: 30, reason: 'Courier charges' }, 201);
  assert.equal(debitNote.receiptNumber.startsWith('RPDN/'), true);
  assert.equal((await ctx.request('POST', `${BASE}/payments-to-partner`, { partnerId: partner.id, amount: 1000, paymentMethod: 'cash', reason: 'Too much' })).status, 409);
  await ctx.ok('POST', `${BASE}/payments-to-partner`, { partnerId: partner.id, amount: 100, paymentMethod: 'bank_transfer', reason: 'Excess deposit returned' }, 201);
  assert.equal((await ctx.ok('GET', `${BASE}/partners/${partner.id}`)).balance, -120);

  // Commission due + payout
  const due = await ctx.ok('GET', `${BASE}/reports/commission-due?partnerId=${partner.id}`);
  assert.equal(due.length, 1);
  assert.equal(due[0].commissionDue, 20);
  const payout = await ctx.ok('POST', `${BASE}/commission-payouts`, { partnerId: partner.id, settlementMode: 'cash' }, 201);
  assert.equal(payout.amount, 20);
  assert.equal(payout.billCount, 1);
  assert.equal(payout.balance, -120);
  assert.equal((await ctx.request('POST', `${BASE}/commission-payouts`, { partnerId: partner.id, settlementMode: 'cash' })).status, 409);
  const otherLine = bill1.lines.find((l: { lineType: string }) => l.lineType === 'manual');
  assert.equal((await ctx.request('POST', `${BASE}/bills/${bill1.id}/refund`, { lineIds: [otherLine.id], reason: 'After payout' })).status, 409);

  // Reports
  const statement = await ctx.ok('GET', `${BASE}/reports/statement?partnerId=${partner.id}&from=2000-01-01&to=2100-12-31`);
  assert.equal(statement.openingBalance, 0);
  assert.equal(statement.closingBalance, -120);
  assert.equal(statement.entries.length, 10);
  assert.equal(statement.entries[statement.entries.length - 1].balance, -120);
  const outstanding = await ctx.ok('GET', `${BASE}/reports/outstanding`);
  assert.equal(outstanding.find((r: { id: number }) => r.id === partner.id).balance, -120);
  const byPartner = await ctx.ok('GET', `${BASE}/reports/bills-by-partner`);
  const row = byPartner.find((r: { partnerId: number }) => r.partnerId === partner.id);
  assert.equal(row.billCount, 2);
  assert.equal(row.netTotal, 200);
  const bookDetail = await ctx.ok('GET', `${BASE}/reference-books/${book.id}`);
  assert.equal(bookDetail.usedCount, 2);
  assert.equal(bookDetail.unusedNumbers.length, 8);
  assert.equal((await ctx.ok('GET', `${BASE}/bills?partnerId=${partner.id}`)).length, 2);
  assert.equal((await ctx.request('GET', `${BASE}/reports/statement`)).status, 422);

  // Permissions
  ctx.asLimitedUser();
  assert.equal((await ctx.request('GET', `${BASE}/partners`)).status, 403);
  assert.equal((await ctx.request('POST', `${BASE}/deposits`, { partnerId: partner.id, amount: 10, paymentMethod: 'cash' })).status, 403);
  ctx.asAdmin();
}
