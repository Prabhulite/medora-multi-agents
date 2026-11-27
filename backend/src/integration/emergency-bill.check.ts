import assert from 'node:assert/strict';
import type { CheckContext } from './context.js';

type Line = { id: number; description: string; amount: number; status: string; quantity: number };
type Bill = { kind: string; movedTo: { admissionId: number; admissionNumber: string } | null; lines: Line[]; advances: Array<{ amount: number; status: string; receiptNumber: string }>; totals: { gross: number; advances: number; balanceDue: number }; account: { status: string }; invoice: { invoiceNumber: string; total: number; paidAmount: number; balanceAmount: number } | null };
type Row = { kind: string; id: number; number: string; charges: number; advances: number; balance: number };

/**
 * ER running bill: charges and advances stay open while the patient is in the ER and are visible every time the bill is
 * opened (edit / remove in place). Admitted: everything moves onto the inpatient bill (one final bill at discharge).
 * Went home: the ER final bill is made with split payment. "Patient bills" lists every running bill.
 */
export default async function check(ctx: CheckContext) {
  const tag = Date.now().toString().slice(-5);
  const er = (id: number) => `/api/inpatient-billing/emergency/${id}`;
  const bills = async () => (await ctx.ok('GET', '/api/inpatient-billing/patient-bills') as Row[]);

  // 1. In the ER: charges added, seen again, corrected and removed; advance taken.
  const p1 = await ctx.ok('POST', '/api/patients', { firstName: 'Erbill', lastName: `Admit ${tag}`, gender: 'male', ageYears: 45, createVisit: false, contact: { mobileNumber: '9876500311' } }, 201);
  const c1 = await ctx.ok('POST', '/api/emergency/cases', { patientId: p1.id, triageCategory: 'red', chiefComplaint: 'Chest pain' }, 201);
  await ctx.ok('PATCH', `/api/emergency/cases/${c1.id}/status`, { status: 'in_care' });
  let bill: Bill = await ctx.ok('GET', `${er(c1.id)}/bill`);
  assert.equal(bill.kind, 'er'); assert.equal(bill.lines.length, 0);
  await ctx.ok('POST', `${er(c1.id)}/charges`, { category: 'service', billHead: 'casualty', description: 'ECG and monitoring', quantity: 1, unitPrice: 400 }, 201);
  await ctx.ok('POST', `${er(c1.id)}/charges`, { category: 'service', billHead: 'equipment', description: 'Oxygen (per hour)', quantity: 2, unitPrice: 150 }, 201);
  bill = await ctx.ok('POST', `${er(c1.id)}/charges`, { category: 'service', billHead: 'consumables', description: 'Wrong item', quantity: 1, unitPrice: 999 }, 201);
  assert.equal(bill.lines.length, 3, 'Earlier ER charges are on the bill when it is opened again');
  const oxygen = bill.lines.find((l) => l.description.startsWith('Oxygen'))!;
  bill = await ctx.ok('PATCH', `${er(c1.id)}/charges/${oxygen.id}`, { quantity: 3 });
  assert.equal(bill.lines.find((l) => l.id === oxygen.id)!.amount, 450, 'Oxygen hours corrected in place');
  const wrong = bill.lines.find((l) => l.description === 'Wrong item')!;
  bill = await ctx.ok('POST', `${er(c1.id)}/charges/${wrong.id}/cancel`, { reason: 'Entered by mistake' });
  bill = await ctx.ok('POST', `${er(c1.id)}/advances`, { amount: 300, method: 'cash' }, 201);
  assert.equal(bill.totals.gross, 850); assert.equal(bill.totals.advances, 300); assert.equal(bill.totals.balanceDue, 550);
  assert.match(bill.advances[0].receiptNumber, /^ERA/, 'ER advance receipt');
  let row = (await bills()).find((r) => r.kind === 'er' && r.id === c1.id);
  assert.ok(row, 'Patient in the ER is on the Patient bills list');
  assert.equal(row!.charges, 850); assert.equal(row!.balance, 550);

  // 2. Admitted from the ER: lines and advance move onto the inpatient bill; the ER bill is closed for changes.
  const ward = await ctx.ok('POST', '/api/inpatient/wards', { code: `ERB${tag}`, name: `ER bill ward ${tag}`, wardType: 'general', floor: 1 }, 201);
  const [bed] = await ctx.ok('POST', `/api/inpatient/wards/${ward.id}/beds`, { numbers: ['E-1'] }, 201);
  await ctx.ok('PATCH', `/api/emergency/cases/${c1.id}/status`, { status: 'admitted', bedId: bed.id, dispositionNote: 'Admit to ward' });
  bill = await ctx.ok('GET', `${er(c1.id)}/bill`);
  assert.equal(bill.account.status, 'moved'); assert.ok(bill.movedTo, 'ER bill points to the inpatient bill');
  assert.equal((await ctx.request('POST', `${er(c1.id)}/charges`, { category: 'service', description: 'Late', quantity: 1, unitPrice: 10 })).status, 409, 'Moved ER bill takes no more charges');
  const ipBill: Bill = await ctx.ok('GET', `/api/inpatient-billing/admissions/${bill.movedTo!.admissionId}/bill`);
  const active = ipBill.lines.filter((l) => l.status === 'active');
  assert.equal(active.length, 2, 'Both ER charges are on the inpatient bill');
  assert.ok(active.every((l) => l.description.includes(c1.caseNumber)), 'Moved lines name the ER case');
  assert.equal(ipBill.totals.advances, 300, 'ER advance counts on the inpatient bill');
  assert.equal(ipBill.totals.balanceDue, 550, 'Inpatient bill shows the ER dues (not "nothing due")');
  const list = await bills();
  assert.ok(!list.some((r) => r.kind === 'er' && r.id === c1.id), 'Moved ER bill leaves the list');
  assert.ok(list.some((r) => r.kind === 'ip' && r.id === bill.movedTo!.admissionId), 'The admission is on the list');

  // 3. Went home from the ER: final ER bill, advance + split payment, printed as an Emergency bill.
  const p2 = await ctx.ok('POST', '/api/patients', { firstName: 'Erbill', lastName: `Home ${tag}`, gender: 'female', ageYears: 30, createVisit: false, contact: { mobileNumber: '9876500312' } }, 201);
  const c2 = await ctx.ok('POST', '/api/emergency/cases', { patientId: p2.id, triageCategory: 'green', chiefComplaint: 'Cut finger' }, 201);
  await ctx.ok('PATCH', `/api/emergency/cases/${c2.id}/status`, { status: 'in_care' });
  await ctx.ok('POST', `${er(c2.id)}/charges`, { category: 'service', billHead: 'casualty', description: 'Suturing', quantity: 1, unitPrice: 500 }, 201);
  await ctx.ok('POST', `${er(c2.id)}/advances`, { amount: 100, method: 'cash' }, 201);
  await ctx.ok('PATCH', `/api/emergency/cases/${c2.id}/status`, { status: 'discharged', dispositionNote: 'Sent home' });
  assert.ok((await bills()).some((r) => r.kind === 'er' && r.id === c2.id), 'Went home, bill not made: still listed');
  const over = await ctx.request('POST', `${er(c2.id)}/finalize`, { discount: 0, payments: [{ method: 'cash', amount: 500 }] });
  assert.ok([400, 422].includes(over.status), 'Paying more than the balance refused');
  bill = await ctx.ok('POST', `${er(c2.id)}/finalize`, { discount: 0, payments: [{ method: 'cash', amount: 300 }, { method: 'upi', amount: 100 }] });
  assert.equal(bill.account.status, 'finalized');
  assert.equal(bill.invoice!.total, 500); assert.equal(bill.invoice!.paidAmount, 500); assert.equal(bill.invoice!.balanceAmount, 0);
  const [inv] = await ctx.dataSource.query('SELECT notes FROM invoices WHERE invoice_number = ?', [bill.invoice!.invoiceNumber]);
  assert.match(String(inv.notes), /^Emergency bill \| Case: /, 'Prints as an Emergency bill');
  const [{ sections }] = await ctx.dataSource.query("SELECT GROUP_CONCAT(i.section) AS sections FROM invoice_items i JOIN invoices v ON v.id = i.invoice_id WHERE v.invoice_number = ?", [bill.invoice!.invoiceNumber]);
  assert.ok(String(sections).length > 0, 'Lines keep their headings');
  assert.equal((await ctx.request('POST', `${er(c2.id)}/finalize`, { discount: 0, payments: [] })).status, 409, 'Final bill cannot be made twice');
  assert.ok(!(await bills()).some((r) => r.kind === 'er' && r.id === c2.id), 'Finished ER bill leaves the open list');
  assert.ok((await ctx.ok('GET', '/api/inpatient-billing/patient-bills?show=all') as Row[]).some((r) => r.kind === 'er' && r.id === c2.id), 'and shows under All');
}
