import assert from 'node:assert/strict';
import type { CheckContext } from './context.js';

/** GST % (price-inclusive) travels from price list / tests / room rates / medicines onto every bill line. */
export default async function check(ctx: CheckContext) {
  const tag = Date.now().toString().slice(-5);
  assert.equal((await ctx.request('POST', '/api/billing/charges', { code: `GBAD${tag}`, name: 'Bad GST', category: 'Other services', unitPrice: 10, gstRate: 7, isActive: true })).status, 422, 'Only 0/5/12/18/28');
  const item = await ctx.ok('POST', '/api/billing/charges', { code: `GST${tag}`, name: 'Taxable item', category: 'Other services', unitPrice: 118, gstRate: 18, isActive: true }, 201);
  assert.equal(Number(item.gstRate), 18);
  const patient = await ctx.ok('POST', '/api/patients', { firstName: 'Gstcheck', lastName: 'Patient', gender: 'male', ageYears: 40, createVisit: false, contact: { mobileNumber: '9876500095' } }, 201);
  const inv = await ctx.ok('POST', '/api/billing/invoices', { patientId: patient.id, items: [{ chargeId: item.id, description: 'From price list', quantity: 1, unitPrice: 0 }, { description: 'Typed taxable line', quantity: 1, unitPrice: 105, gstRate: 5 }, { description: 'Exempt consult', quantity: 1, unitPrice: 500 }], discount: 0, tax: 0 }, 201);
  const rates = inv.items.map((i: { description: string; gstRate: string | null }) => [i.description, i.gstRate === null ? null : Number(i.gstRate)]);
  assert.deepEqual(rates.sort(), [['Exempt consult', null], ['Taxable item', 18], ['Typed taxable line', 5]].sort());
  assert.equal(Number(inv.total), 723, 'Prices are GST-inclusive: total is the sum of the typed prices');
  // Medicine HSN / GST can be set without re-importing stock.
  const [med] = await ctx.dataSource.query('SELECT id FROM medications WHERE is_active = 1 ORDER BY id LIMIT 1');
  assert.equal((await ctx.ok('PATCH', `/api/pharmacy/medications-tax/${med.id}`, { hsnCode: '30049099', gstRate: 5 })).gstRate, 5);
  assert.equal((await ctx.request('PATCH', `/api/pharmacy/medications-tax/${med.id}`, { hsnCode: '30A', gstRate: 5 })).status, 422);
  const listed = (await ctx.ok('GET', '/api/pharmacy/medications-tax')).find((m: { id: number }) => m.id === Number(med.id));
  assert.equal(listed.hsnCode, '30049099');
  // Bulk: tick several medicines and set GST and/or HSN once; a field left out keeps each medicine's own value.
  const trio: Array<{ id: number; hsn: string | null; gst: string | null }> = await ctx.dataSource.query('SELECT id, hsn_code AS hsn, gst_rate AS gst FROM medications WHERE is_active = 1 ORDER BY id LIMIT 3');
  const ids = trio.map((m) => Number(m.id));
  const gstOnly = await ctx.ok('POST', '/api/pharmacy/medications-tax/bulk', { ids, gstRate: 12 }) as Array<{ id: number; hsnCode: string | null; gstRate: number }>;
  assert.equal(gstOnly.length, 3);
  assert.ok(gstOnly.every((m) => m.gstRate === 12), 'GST applied to every ticked medicine');
  assert.equal(gstOnly.find((m) => m.id === Number(med.id))!.hsnCode, '30049099', 'HSN kept when only GST is applied');
  const hsnOnly = await ctx.ok('POST', '/api/pharmacy/medications-tax/bulk', { ids, hsnCode: '30042019' }) as Array<{ hsnCode: string; gstRate: number }>;
  assert.ok(hsnOnly.every((m) => m.hsnCode === '30042019' && m.gstRate === 12), 'HSN applied, GST kept');
  assert.equal((await ctx.request('POST', '/api/pharmacy/medications-tax/bulk', { ids })).status, 422, 'Nothing to apply is refused');
  assert.equal((await ctx.request('POST', '/api/pharmacy/medications-tax/bulk', { ids: [], gstRate: 5 })).status, 422, 'No medicine ticked is refused');
  assert.equal((await ctx.request('POST', '/api/pharmacy/medications-tax/bulk', { ids: [...ids, 99999999], gstRate: 5 })).status, 404, 'Unknown medicine refused');
  assert.ok((await ctx.dataSource.query('SELECT gst_rate AS g FROM medications WHERE id IN (?)', [ids])).every((r: { g: string }) => Number(r.g) === 12), 'A refused bulk change saves nothing');
  for (const m of trio) await ctx.dataSource.query('UPDATE medications SET hsn_code = ?, gst_rate = ? WHERE id = ?', [m.hsn, m.gst, m.id]);
  await ctx.ok('PATCH', `/api/pharmacy/medications-tax/${med.id}`, { hsnCode: '30049099', gstRate: 5 });
  // Inpatient: room rate GST, price-list GST and imaging GST reach the bill lines and the final invoice.
  const ward = await ctx.ok('POST', '/api/inpatient/wards', { code: `SUITE${tag}`, name: 'Deluxe suite', wardType: 'private', floor: 3 }, 201);
  const [bed] = await ctx.ok('POST', `/api/inpatient/wards/${ward.id}/beds`, { numbers: ['S-1'] }, 201);
  await ctx.ok('POST', '/api/inpatient-billing/tariffs', { wardId: ward.id, dailyRate: 6300, gstRate: 5, effectiveFrom: '2020-01-01' }, 201);
  const admission = await ctx.ok('POST', '/api/inpatient/admissions', { patientId: patient.id, bedId: bed.id }, 201);
  const posted = await ctx.ok('POST', `/api/inpatient-billing/admissions/${admission.id}/room-charges`, {});
  assert.ok(posted.bill.lines.filter((l: { category: string }) => l.category === 'room').every((l: { gstRate: number }) => l.gstRate === 5), 'Room rent above 5000 carries 5% GST');
  await ctx.ok('POST', `/api/inpatient-billing/admissions/${admission.id}/charges`, { category: 'service', chargeMasterId: item.id, quantity: 1 }, 201);
  const modality = await ctx.ok('POST', '/api/radiology/modalities', { modalityCode: `G${tag}`, modalityName: 'Taxable scan', price: 1050, turnaroundHours: 4, gstRate: 5 }, 201);
  await ctx.ok('POST', '/api/radiology/orders', { patientId: patient.id, modalityId: modality.id, studyName: 'Check' }, 201);
  const bill = await ctx.ok('GET', `/api/inpatient-billing/admissions/${admission.id}/bill`);
  assert.equal(bill.lines.find((l: { description: string }) => l.description.startsWith('Taxable item')).gstRate, 18);
  assert.equal(bill.lines.find((l: { description: string }) => l.description.includes('Taxable scan')).gstRate, 5);

  // The admissions list's "Due" button: running inpatient bill + the patient's unpaid bills.
  const unpaid = async () => Number((await ctx.dataSource.query("SELECT COALESCE(SUM(balance_amount),0) AS s FROM invoices WHERE patient_id = ? AND status IN ('open','partially_paid')", [patient.id]))[0].s);
  const [running] = await ctx.ok('GET', `/api/inpatient/admissions/dues?ids=${admission.id}`);
  assert.equal(running.runningBill, bill.totals.balanceDue, 'Running bill matches the inpatient bill balance');
  assert.ok(running.runningBill > 0, 'A stay with charges shows money due');
  assert.equal(running.invoiceBalance, await unpaid(), 'Unpaid bills of the patient are counted');
  assert.equal(Math.round(running.totalDue * 100), Math.round((running.runningBill + running.invoiceBalance) * 100));

  // Emergency / counter medicine for an admitted patient goes on the running inpatient bill and shows as pharmacy dues.
  const [stockBatch] = await ctx.dataSource.query('SELECT id, selling_price AS price, quantity FROM inventory_batches WHERE is_active = 1 AND is_quarantined = 0 AND quantity > 0 AND expiry_date >= CURRENT_DATE() ORDER BY expiry_date, id LIMIT 1');
  if (stockBatch) {
    const before = running.pharmacyOnStayBill;
    await ctx.ok('POST', '/api/pharmacy/inventory/dispense', { batchId: Number(stockBatch.id), quantity: 1, patientId: patient.id, chargeToAdmission: true });
    const [afterIssue] = await ctx.ok('GET', `/api/inpatient/admissions/dues?ids=${admission.id}`);
    assert.equal(Math.round((afterIssue.pharmacyOnStayBill - before) * 100), Math.round(Number(stockBatch.price) * 100), 'The medicine is on the stay bill at its selling price');
    assert.ok(afterIssue.pharmacyDue >= afterIssue.pharmacyOnStayBill, 'Pharmacy dues include it');
    const outpatient = await ctx.ok('POST', '/api/patients', { firstName: 'Notadmitted', lastName: 'Gst', gender: 'male', ageYears: 30, createVisit: false, contact: { mobileNumber: '9876500071' } }, 201);
    assert.equal((await ctx.request('POST', '/api/pharmacy/inventory/dispense', { batchId: Number(stockBatch.id), quantity: 1, patientId: outpatient.id, chargeToAdmission: true })).status, 422, 'A patient who is not admitted cannot be put on an inpatient bill');
  }

  // Billing-only medicine (stock is kept in the hospital's own pharmacy software): typed rate, no stock change, removable.
  const [anyMed] = await ctx.dataSource.query('SELECT id, brand_name AS name FROM medications WHERE is_active = 1 ORDER BY id LIMIT 1');
  const stockBefore = Number((await ctx.dataSource.query('SELECT COALESCE(SUM(quantity),0) AS q FROM inventory_batches WHERE medication_id = ?', [anyMed.id]))[0].q);
  const found = await ctx.ok('GET', `/api/inpatient-billing/medicines?search=${encodeURIComponent(String(anyMed.name).slice(0, 4))}`) as Array<{ id: number }>;
  assert.ok(found.some((m) => m.id === Number(anyMed.id)), 'Medicine search finds it');
  assert.equal((await ctx.request('POST', `/api/inpatient-billing/admissions/${admission.id}/charges`, { category: 'pharmacy', quantity: 1, unitPrice: 10 })).status, 422, 'A medicine must be chosen');
  const withMed = await ctx.ok('POST', `/api/inpatient-billing/admissions/${admission.id}/charges`, { category: 'pharmacy', medicationId: Number(anyMed.id), quantity: 3, unitPrice: 12.5 }, 201);
  const medLine = withMed.lines.find((l: { category: string; amount: number; description: string }) => l.category === 'pharmacy' && l.amount === 37.5);
  assert.ok(medLine && String(medLine.description).startsWith(String(anyMed.name)), 'Medicine line at the typed rate, named on the bill');
  assert.equal(medLine.head, 'pharmacy', 'Filed under Pharmacy charges');
  assert.equal(Number((await ctx.dataSource.query('SELECT COALESCE(SUM(quantity),0) AS q FROM inventory_batches WHERE medication_id = ?', [anyMed.id]))[0].q), stockBefore, 'Medora stock is not changed');
  await ctx.ok('POST', `/api/inpatient-billing/admissions/${admission.id}/charges/${medLine.id}/cancel`, { reason: 'Entered twice' });
  await ctx.dataSource.query("UPDATE admissions SET status='discharged', discharged_at=CURRENT_TIMESTAMP() WHERE id=?", [admission.id]);
  const fin = await ctx.ok('POST', `/api/inpatient-billing/admissions/${admission.id}/finalize`, { discount: 0, tax: 0, applyAdvances: true });
  const items = await ctx.dataSource.query('SELECT description, gst_rate AS gst FROM invoice_items WHERE invoice_id = ?', [fin.invoice.id]);
  assert.ok(items.some((i: { description: string; gst: string }) => i.description.startsWith('Bed charges') && Number(i.gst) === 5));
  assert.ok(items.some((i: { description: string; gst: string }) => i.description.includes('Taxable item') && Number(i.gst) === 18));
  // Once final-billed, the stay is no longer a running bill; its unpaid final bill is counted instead.
  const [afterFinal] = await ctx.ok('GET', `/api/inpatient/admissions/dues?ids=${admission.id}`);
  assert.equal(afterFinal.runningBill, 0, 'Final-billed stay has no running bill');
  assert.equal(afterFinal.invoiceBalance, await unpaid(), 'The final bill balance is counted as an unpaid bill');
  assert.ok(afterFinal.invoiceBalance >= Number(fin.invoice.balanceAmount));
  await ctx.dataSource.query("UPDATE beds SET status='available' WHERE id=?", [bed.id]);
}
