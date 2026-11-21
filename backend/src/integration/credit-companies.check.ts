import assert from 'node:assert/strict';
import type { CheckContext } from './context.js';

const BASE = '/api/credit-companies';

export default async function check(ctx: CheckContext) {
  const { ok, request, dataSource } = ctx;
  const tag = `CCIT${Date.now().toString(36).toUpperCase()}`;
  const [{ today }] = await dataSource.query("SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS today");

  // Permissions
  ctx.asLimitedUser();
  assert.equal((await request('GET', `${BASE}/companies`)).status, 403);
  assert.equal((await request('POST', `${BASE}/bills`, { companyId: 1, invoiceId: 1 })).status, 403);
  ctx.asAdmin();

  // Companies
  assert.equal((await request('POST', `${BASE}/companies`, { code: 'bad code!', name: '' })).status, 422);
  const company = await ok('POST', `${BASE}/companies`, { code: `${tag}-A`, name: 'Credit Check Corporate', companyType: 'corporate', creditLimit: 1500, creditDays: 30 }, 201);
  assert.equal(company.creditLimit, 1500);
  assert.equal((await request('POST', `${BASE}/companies`, { code: `${tag}-A`, name: 'Duplicate' })).status, 409);
  assert.equal((await ok('GET', `${BASE}/companies?search=${tag}`)).some((c: { id: number }) => c.id === company.id), true);

  // Coverage
  const coverage = await ok('POST', `${BASE}/coverages`, { companyId: company.id, patientId: 1, memberNumber: `${tag}-M1`, validFrom: '2020-01-01', coveragePercent: 80 }, 201);
  assert.equal((await request('POST', `${BASE}/coverages`, { companyId: company.id, patientId: 1, memberNumber: `${tag}-M2`, validFrom: '2021-01-01' })).status, 409);
  assert.equal((await request('POST', `${BASE}/coverages`, { companyId: company.id, patientId: 1, memberNumber: 'X', validFrom: '2021-01-01', validTo: '2020-01-01' })).status, 422);

  // Seed invoices directly (billing module owns invoices; we only read them)
  const seed = async (suffix: string, status: string) => {
    const result = await dataSource.query('INSERT INTO invoices (invoice_number, patient_id, status, subtotal, total, paid_amount, balance_amount) VALUES (?, 1, ?, 1000, 1000, 0, 1000)', [`${tag}-${suffix}`, status]);
    return Number(result.insertId);
  };
  const inv1 = await seed('I1', 'open'); const inv2 = await seed('I2', 'open'); const inv3 = await seed('I3', 'cancelled');

  // Credit bills
  const bill1 = await ok('POST', `${BASE}/bills`, { companyId: company.id, invoiceId: inv1, amount: 600, billType: 'opd' }, 201);
  assert.equal(bill1.coverageId, coverage.id);
  assert.equal(bill1.outstandingAmount, 600);
  assert.equal((await request('POST', `${BASE}/bills`, { companyId: company.id, invoiceId: inv1, amount: 500 })).status, 409);
  assert.equal((await request('POST', `${BASE}/bills`, { companyId: company.id, invoiceId: inv3 })).status, 409);
  assert.equal((await request('POST', `${BASE}/bills`, { companyId: company.id, invoiceId: inv2, amount: 901 })).status, 409);
  assert.equal((await request('POST', `${BASE}/bills`, { companyId: company.id, invoiceId: inv2, amount: 10.555 })).status, 422);
  const bill2 = await ok('POST', `${BASE}/bills`, { companyId: company.id, invoiceId: inv2, amount: 800, billType: 'inpatient' }, 201);
  const lookup = await ok('GET', `${BASE}/invoices?search=${tag}-I1`);
  assert.equal(lookup.find((i: { id: number }) => i.id === inv1).assignableAmount, 400);

  // Settlements
  assert.equal((await request('POST', `${BASE}/settlements`, { companyId: company.id, receivedOn: today, method: 'cheque', amount: 700, allocations: [{ creditBillId: bill1.id, amount: 600 }, { creditBillId: bill2.id, amount: 100 }] })).status, 422);
  assert.equal((await request('POST', `${BASE}/settlements`, { companyId: company.id, receivedOn: today, method: 'cash', amount: 700, allocations: [{ creditBillId: bill1.id, amount: 600 }] })).status, 422);
  const settlement = await ok('POST', `${BASE}/settlements`, { companyId: company.id, receivedOn: today, method: 'cheque', referenceNumber: `${tag}-CHQ`, bankName: 'Synthetic Bank', amount: 700, allocations: [{ creditBillId: bill1.id, amount: 600 }, { creditBillId: bill2.id, amount: 100 }] }, 201);
  assert.equal(settlement.allocations.length, 2);
  assert.equal((await ok('GET', `${BASE}/bills/${bill1.id}`)).status, 'settled');
  assert.equal((await ok('GET', `${BASE}/bills/${bill2.id}`)).outstandingAmount, 700);
  assert.equal((await request('POST', `${BASE}/settlements`, { companyId: company.id, receivedOn: today, method: 'cash', amount: 800, allocations: [{ creditBillId: bill2.id, amount: 800 }] })).status, 409);
  assert.notEqual((await ok('POST', `${BASE}/settlements/${settlement.id}/realize`)).realizedAt, null);

  // Credit note / write-off with approval
  assert.equal((await request('POST', `${BASE}/adjustments`, { creditBillId: bill2.id, adjustmentType: 'write_off', amount: 701, reason: 'Too large' })).status, 409);
  const adjustment = await ok('POST', `${BASE}/adjustments`, { creditBillId: bill2.id, adjustmentType: 'write_off', amount: 50, reason: 'Disallowed consumables' }, 201);
  assert.equal(adjustment.status, 'pending');
  assert.equal((await ok('POST', `${BASE}/adjustments/${adjustment.id}/decision`, { decision: 'approve' })).status, 'approved');
  assert.equal((await request('POST', `${BASE}/adjustments/${adjustment.id}/decision`, { decision: 'approve' })).status, 409);
  assert.equal((await ok('GET', `${BASE}/bills/${bill2.id}`)).outstandingAmount, 650);

  // Cancellation rules
  assert.equal((await request('POST', `${BASE}/bills/${bill1.id}/cancel`, { reason: 'Wrong company' })).status, 409);
  assert.equal((await request('POST', `${BASE}/settlements/${settlement.id}/cancel`, {})).status, 422);
  const cancelled = await ok('POST', `${BASE}/settlements/${settlement.id}/cancel`, { reason: 'Cheque returned unpaid' });
  assert.equal(cancelled.status, 'cancelled');
  assert.equal((await request('POST', `${BASE}/settlements/${settlement.id}/cancel`, { reason: 'Again please' })).status, 409);
  const reopened = await ok('GET', `${BASE}/bills/${bill1.id}`);
  assert.equal(reopened.status, 'outstanding');
  assert.equal(reopened.outstandingAmount, 600);
  assert.equal((await ok('POST', `${BASE}/bills/${bill1.id}/cancel`, { reason: 'Wrong company' })).status, 'cancelled');

  // Reports: only bill2 remains (800 - 50 write-off = 750)
  const dues = await ok('GET', `${BASE}/reports/dues?companyId=${company.id}`);
  assert.equal(dues.rows[0].outstanding, 750);
  const aging = await ok('GET', `${BASE}/reports/aging?companyId=${company.id}`);
  assert.equal(aging.rows[0]['0_30'], 750);
  assert.equal(aging.totals.total, 750);
  const statement = await ok('GET', `${BASE}/reports/statement?companyId=${company.id}&from=2020-01-01&to=${today}`);
  assert.equal(statement.closingBalance, 750);
  assert.equal((await request('GET', `${BASE}/reports/statement?companyId=${company.id}&from=${today}&to=2020-01-01`)).status, 422);
  const history = await ok('GET', `${BASE}/reports/settlements?companyId=${company.id}&includeCancelled=true`);
  assert.equal(history.rows.some((r: { id: number; status: string }) => r.id === settlement.id && r.status === 'cancelled'), true);
  assert.equal(history.total, 0);

  // Limited user cannot settle
  ctx.asLimitedUser();
  assert.equal((await request('POST', `${BASE}/settlements/${settlement.id}/cancel`, { reason: 'Not allowed' })).status, 403);
  ctx.asAdmin();
}
