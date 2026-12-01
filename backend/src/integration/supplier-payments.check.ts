import assert from 'node:assert/strict';
import type { CheckContext } from './context.js';

/** Supplier payment vouchers: prepare -> approve -> settle, segregation of duties, over-allocation and consistency with procurement payments. */
export default async function check(ctx: CheckContext) {
  const { ok, request, dataSource } = ctx;
  ctx.asAdmin();
  const base = '/api/supplier-payments';
  const supplier = await ok('POST', '/api/pharmacy/suppliers', { code: 'SPAY-SUP-1', name: 'Supplier Payments Test Supplier' }, 201);
  const invA = await ok('POST', '/api/pharmacy/supplier-invoices', { supplierId: supplier.id, invoiceNumber: 'SPAY-INV-A', invoiceDate: '2026-01-01', dueDate: '2026-01-31', amount: 1000 }, 201);
  const invB = await ok('POST', '/api/pharmacy/supplier-invoices', { supplierId: supplier.id, invoiceNumber: 'SPAY-INV-B', invoiceDate: '2026-01-02', amount: 500 }, 201);
  // Existing direct payment endpoint keeps working and is reflected in dues.
  await ok('POST', `/api/pharmacy/supplier-invoices/${invA.id}/payments`, { amount: 200, paidOn: '2026-01-05', method: 'cash' }, 201);
  const [{ id: otherUserId }] = await dataSource.query("SELECT id FROM users WHERE username = 'integration_driver'");
  const handOver = (voucherId: number) => dataSource.query('UPDATE supplier_payment_vouchers SET prepared_by_user_id = ? WHERE id = ?', [otherUserId, voucherId]);

  let dues = await ok('GET', `${base}/dues?supplierId=${supplier.id}`);
  assert.equal(dues.invoices.find((i: { id: number }) => i.id === invA.id).outstanding, 800);
  assert.equal(dues.suppliers[0].outstanding, 1300);

  // Validation failures (422).
  assert.equal((await request('POST', `${base}/vouchers`, { supplierId: supplier.id, voucherDate: '2026-01-10', paymentMethod: 'cash', lines: [{ supplierInvoiceId: invA.id, amount: 900 }] })).status, 422);
  assert.equal((await request('POST', `${base}/vouchers`, { supplierId: supplier.id, voucherDate: '2026-01-10', paymentMethod: 'cheque', lines: [{ supplierInvoiceId: invA.id, amount: 10 }] })).status, 422);
  assert.equal((await request('POST', `${base}/vouchers`, { supplierId: supplier.id, voucherDate: '2026-01-10', paymentMethod: 'cash', lines: [{ supplierInvoiceId: invA.id, amount: 10.123 }] })).status, 422);

  const voucher = await ok('POST', `${base}/vouchers`, { supplierId: supplier.id, voucherDate: '2026-01-10', paymentMethod: 'cheque', chequeNumber: 'SPAY-CHQ-1', chequeDate: '2026-01-12', bankName: 'Test Bank', notes: 'January dues', lines: [{ supplierInvoiceId: invA.id, amount: 500 }, { supplierInvoiceId: invB.id, amount: 500 }] }, 201);
  assert.equal(voucher.status, 'draft');
  assert.equal(voucher.totalAmount, 1000);
  assert.match(voucher.voucherNumber, /^SPV\//);
  // Reservation by the draft: only 300 of invoice A is still available.
  assert.equal((await request('POST', `${base}/vouchers`, { supplierId: supplier.id, voucherDate: '2026-01-10', paymentMethod: 'cash', lines: [{ supplierInvoiceId: invA.id, amount: 400 }] })).status, 422);
  dues = await ok('GET', `${base}/dues?supplierId=${supplier.id}`);
  assert.equal(dues.invoices.find((i: { id: number }) => i.id === invA.id).available, 300);

  // Segregation of duties: preparer cannot approve (409).
  assert.equal((await request('POST', `${base}/vouchers/${voucher.id}/approve`, {})).status, 409);
  await handOver(voucher.id);
  assert.equal((await ok('POST', `${base}/vouchers/${voucher.id}/approve`, { comments: 'Checked against GRN' })).status, 'approved');
  assert.equal((await request('PUT', `${base}/vouchers/${voucher.id}`, { supplierId: supplier.id, voucherDate: '2026-01-10', paymentMethod: 'cash', lines: [{ supplierInvoiceId: invA.id, amount: 1 }] })).status, 409);

  ctx.asLimitedUser();
  assert.equal((await request('GET', `${base}/vouchers`)).status, 403);
  assert.equal((await request('POST', `${base}/vouchers/${voucher.id}/settle`, { paidOn: '2026-01-12', paymentMethod: 'cheque', chequeNumber: 'SPAY-CHQ-1', chequeDate: '2026-01-12', bankName: 'Test Bank' })).status, 403);
  ctx.asAdmin();

  const settled = await ok('POST', `${base}/vouchers/${voucher.id}/settle`, { paidOn: '2026-01-12', paymentMethod: 'cheque', chequeNumber: 'SPAY-CHQ-1', chequeDate: '2026-01-12', bankName: 'Test Bank' });
  assert.equal(settled.status, 'settled');
  assert.ok(settled.lines.every((l: { supplierInvoicePaymentId: number | null }) => l.supplierInvoicePaymentId));
  const invoices = await ok('GET', '/api/pharmacy/supplier-invoices');
  assert.equal(Number(invoices.find((i: { id: number }) => i.id === invA.id).paidAmount), 700);
  assert.equal(Number(invoices.find((i: { id: number }) => i.id === invB.id).balance), 0);
  assert.equal((await request('POST', `${base}/vouchers/${voucher.id}/cancel`, { reason: 'Attempt to cancel settled' })).status, 409);
  assert.equal((await request('POST', `${base}/vouchers/${voucher.id}/settle`, { paidOn: '2026-01-12', paymentMethod: 'cash' })).status, 409);

  // Cancel releases the reservation.
  const draft = await ok('POST', `${base}/vouchers`, { supplierId: supplier.id, voucherDate: '2026-01-15', paymentMethod: 'cash', lines: [{ supplierInvoiceId: invA.id, amount: 300 }] }, 201);
  assert.equal((await request('POST', `${base}/vouchers`, { supplierId: supplier.id, voucherDate: '2026-01-15', paymentMethod: 'cash', lines: [{ supplierInvoiceId: invA.id, amount: 1 }] })).status, 422);
  assert.equal((await ok('POST', `${base}/vouchers/${draft.id}/cancel`, { reason: 'Prepared in error' })).status, 'cancelled');

  // A direct payment after approval consumes the balance; settlement then refuses (no overpayment).
  const late = await ok('POST', `${base}/vouchers`, { supplierId: supplier.id, voucherDate: '2026-01-16', paymentMethod: 'bank_transfer', bankReference: 'SPAY-NEFT-1', lines: [{ supplierInvoiceId: invA.id, amount: 300 }] }, 201);
  await handOver(late.id);
  await ok('POST', `${base}/vouchers/${late.id}/approve`, {});
  await ok('POST', `/api/pharmacy/supplier-invoices/${invA.id}/payments`, { amount: 300, paidOn: '2026-01-17', method: 'cash' }, 201);
  assert.equal((await request('POST', `${base}/vouchers/${late.id}/settle`, { paidOn: '2026-01-18', paymentMethod: 'bank_transfer', bankReference: 'SPAY-NEFT-1' })).status, 409);
  assert.equal(Number((await ok('GET', '/api/pharmacy/supplier-invoices')).find((i: { id: number }) => i.id === invA.id).paidAmount), 1000);
  assert.equal((await ok('POST', `${base}/vouchers/${late.id}/reject`, { reason: 'Paid directly' })).status, 'rejected');

  const report = await ok('GET', `${base}/reports/payments?from=2026-01-01&to=2026-01-31&supplierId=${supplier.id}`);
  assert.equal(report.total, 1500);
  assert.equal(report.payments.filter((p: { voucherNumber: string | null }) => p.voucherNumber === voucher.voucherNumber).length, 2);
  const summary = await ok('GET', `${base}/reports/status-summary?from=2026-01-01&to=2026-01-31`);
  assert.ok(summary.find((s: { status: string }) => s.status === 'settled').count >= 1);
  assert.equal((await ok('GET', `${base}/vouchers?status=settled&search=${encodeURIComponent(voucher.voucherNumber)}`)).length, 1);
  assert.equal((await request('GET', `${base}/reports/payments?from=2026-02-01&to=2026-01-01`)).status, 422);
}
