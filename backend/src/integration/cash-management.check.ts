import assert from 'node:assert/strict';
import type { CheckContext } from './context.js';

/** Cash management: drawers, cash in/out, transfers, adjustments, handover, petty cash and reports. */
export default async function check(ctx: CheckContext) {
  const { ok, request, dataSource } = ctx;
  // A second user stands in as the "other person" for maker-checker approvals (approver must differ from requester).
  await dataSource.query("INSERT IGNORE INTO users (employee_id,username,full_name,password_hash,is_active,is_super_admin,session_version) VALUES ('CM-PEER','cash_mgmt_peer','Cash Management Peer','not-a-login',1,0,1)");
  const [{ id: peerId }] = await dataSource.query("SELECT id FROM users WHERE username='cash_mgmt_peer'") as Array<{ id: number }>;
  const raisedByPeer = async (table: string, column: string, id: number) => dataSource.query(`UPDATE ${table} SET ${column}=? WHERE id=?`, [peerId, id]);

  // Drawers
  const drawerA = await ok('POST', '/api/cash-management/drawers', { code: 'CM-DRW-A', name: 'Main cashier drawer', location: 'OPD counter' }, 201);
  const drawerB = await ok('POST', '/api/cash-management/drawers', { code: 'CM-DRW-B', name: 'Pharmacy float' }, 201);
  assert.equal((await request('POST', '/api/cash-management/drawers', { code: 'CM-DRW-A', name: 'Duplicate' })).status, 409);
  assert.equal(drawerA.cashBalance, 0);

  // Cash in / out
  const cashIn = await ok('POST', '/api/cash-management/transactions', { drawerId: drawerA.id, txnType: 'cash_in', method: 'cash', amount: 1000, category: 'Opening float', reason: 'Float from main safe' }, 201);
  assert.match(cashIn.txnNo, /^CMIN\//);
  assert.equal((await request('POST', '/api/cash-management/transactions', { drawerId: drawerA.id, txnType: 'cash_in', method: 'cash', amount: 10.125, category: 'Float', reason: 'Bad precision' })).status, 422);
  const cashOut = await ok('POST', '/api/cash-management/transactions', { drawerId: drawerA.id, txnType: 'cash_out', amount: 300, category: 'Bank deposit', reason: 'Excess cash to safe' }, 201);
  assert.equal((await request('POST', '/api/cash-management/transactions', { drawerId: drawerA.id, txnType: 'cash_out', amount: 5000, category: 'Bank deposit', reason: 'Too much' })).status, 409);
  assert.equal((await ok('GET', `/api/cash-management/drawers/${drawerA.id}`)).cashBalance, 700);

  // Cash-out cancellation needs approval by someone other than the requester
  assert.equal((await ok('POST', `/api/cash-management/transactions/${cashOut.id}/cancel`, { reason: 'Deposit not made' })).status, 'cancel_requested');
  assert.equal((await request('POST', `/api/cash-management/transactions/${cashOut.id}/cancel/approve`)).status, 409);
  await raisedByPeer('cash_drawer_transactions', 'cancel_requested_by_user_id', cashOut.id);
  assert.equal((await ok('POST', `/api/cash-management/transactions/${cashOut.id}/cancel/approve`)).status, 'cancelled');
  assert.equal((await request('POST', `/api/cash-management/transactions/${cashOut.id}/cancel`, { reason: 'Again' })).status, 409);
  assert.equal((await ok('GET', `/api/cash-management/drawers/${drawerA.id}`)).cashBalance, 1000);

  // Transfer A -> B with receipt acknowledgement
  const transfer = await ok('POST', '/api/cash-management/transfers', { fromDrawerId: drawerA.id, toDrawerId: drawerB.id, amount: 200, notes: 'Float for pharmacy' }, 201);
  assert.equal(transfer.status, 'sent');
  assert.equal((await request('POST', '/api/cash-management/transfers', { fromDrawerId: drawerA.id, toDrawerId: drawerA.id, amount: 1 })).status, 422);
  assert.equal((await ok('POST', `/api/cash-management/transfers/${transfer.id}/receive`)).status, 'received');
  assert.equal((await request('POST', `/api/cash-management/transfers/${transfer.id}/receive`)).status, 409);
  assert.equal((await ok('GET', `/api/cash-management/drawers/${drawerB.id}`)).cashBalance, 200);

  // Adjustment on drawer B (maker-checker)
  const adjustment = await ok('POST', '/api/cash-management/adjustments', { drawerId: drawerB.id, method: 'cash', newBalance: 150, reason: 'Count short by 50' }, 201);
  assert.equal(adjustment.amount, -50);
  assert.equal((await request('POST', `/api/cash-management/adjustments/${adjustment.id}/approve`)).status, 409);
  await raisedByPeer('cash_drawer_adjustments', 'requested_by_user_id', adjustment.id);
  assert.equal((await ok('POST', `/api/cash-management/adjustments/${adjustment.id}/approve`)).status, 'approved');
  assert.equal((await ok('GET', `/api/cash-management/drawers/${drawerB.id}`)).cashBalance, 150);

  // Handover drawer A to the peer with a matching count
  const handover = await ok('POST', `/api/cash-management/drawers/${drawerA.id}/handover`, { toUserId: peerId, counted: { cash: 800 } }, 201);
  assert.equal(handover.varianceTotal, 0);
  assert.equal((await request('POST', `/api/cash-management/drawers/${drawerA.id}/handover`, { toUserId: peerId, counted: { cash: 800 } })).status, 409);
  assert.equal((await ok('GET', `/api/cash-management/drawers/${drawerA.id}`)).custodianUserId, peerId);

  // Petty cash: request -> approve (different user) -> pay -> partial return
  const voucher = await ok('POST', '/api/cash-management/petty-cash', { payeeName: 'Synthetic Courier', category: 'CM-Courier', purpose: 'Sample dispatch', amount: 100, departmentId: 1 }, 201);
  assert.match(voucher.voucherNo, /^CMPCV\//);
  assert.equal((await request('POST', `/api/cash-management/petty-cash/${voucher.id}/approve`, {})).status, 409);
  await raisedByPeer('petty_cash_vouchers', 'requested_by_user_id', voucher.id);
  assert.equal((await ok('POST', `/api/cash-management/petty-cash/${voucher.id}/approve`, {})).status, 'approved');
  assert.equal((await ok('POST', `/api/cash-management/petty-cash/${voucher.id}/pay`, { drawerId: drawerA.id })).status, 'paid');
  assert.equal((await request('POST', `/api/cash-management/petty-cash/${voucher.id}/pay`, { drawerId: drawerA.id })).status, 409);
  assert.equal((await ok('POST', `/api/cash-management/petty-cash/${voucher.id}/return`, { amount: 30, note: 'Unused' })).returnedAmount, 30);
  assert.equal((await request('POST', `/api/cash-management/petty-cash/${voucher.id}/return`, { amount: 100 })).status, 422);
  const big = await ok('POST', '/api/cash-management/petty-cash', { payeeName: 'Synthetic Vendor', category: 'CM-Repairs', purpose: 'Large repair', amount: 100000 }, 201);
  await raisedByPeer('petty_cash_vouchers', 'requested_by_user_id', big.id);
  await ok('POST', `/api/cash-management/petty-cash/${big.id}/approve`, {});
  assert.equal((await request('POST', `/api/cash-management/petty-cash/${big.id}/pay`, { drawerId: drawerA.id })).status, 409);

  // Reports
  const ledger = await ok('GET', `/api/cash-management/reports/drawer-ledger?drawerId=${drawerA.id}&from=2000-01-01&to=2100-12-31`);
  assert.equal(ledger.closing.cash, 730);
  assert.equal(ledger.entries.at(-1).running.cash, 730);
  assert.equal((await ok('GET', `/api/cash-management/drawers/${drawerA.id}`)).cashBalance, 730);
  const categories = await ok('GET', '/api/cash-management/reports/petty-cash-by-category?from=2000-01-01&to=2100-12-31');
  const courier = categories.find((row: { category: string }) => row.category === 'CM-Courier');
  assert.equal(courier.net, 70);
  const open = await ok('GET', '/api/cash-management/reports/open-items');
  assert.ok(open.pettyCash.some((v: { id: number }) => v.id === big.id));
  assert.equal((await request('GET', '/api/cash-management/reports/drawer-ledger?drawerId=1&from=2026-02-01&to=2026-01-01')).status, 422);

  // Permissions
  ctx.asLimitedUser();
  assert.equal((await request('GET', '/api/cash-management/drawers')).status, 403);
  assert.equal((await request('POST', '/api/cash-management/petty-cash', { payeeName: 'X', category: 'Y', purpose: 'Z', amount: 1 })).status, 403);
  ctx.asAdmin();
  assert.equal((await ok('GET', '/api/cash-management/drawers')).some((d: { code: string }) => d.code === 'CM-DRW-A'), true);
}
