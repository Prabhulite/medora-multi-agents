import assert from 'node:assert/strict';
import type { CheckContext } from './context.js';

/** Excel / CSV stock import: preview marks bad rows, commit is all-or-nothing, new medicines are added once. */
export default async function check(ctx: CheckContext) {
  const { parseExpiry } = await import('../modules/pharmacy/services/stock-import.js');
  assert.equal(parseExpiry('2027-03-31'), '2027-03-31');
  assert.equal(parseExpiry('31/03/2027'), '2027-03-31');
  assert.equal(parseExpiry('5-4-28'), '2028-04-05');
  assert.equal(parseExpiry('02/2028'), '2028-02-29', 'Month-only expiry means the last day of that month');
  assert.equal(parseExpiry('Mar-2027'), '2027-03-31');
  assert.equal(parseExpiry(46477), '2027-03-31', 'Excel day number');
  assert.equal(parseExpiry('31/02/2027'), null);
  assert.equal(parseExpiry('soon'), null);

  const [existing] = await ctx.dataSource.query('SELECT id, medicine_code AS code, brand_name AS brand FROM medications WHERE is_active = 1 ORDER BY id LIMIT 1');
  assert.ok(existing, 'An active medicine exists to import against');
  const year = new Date().getFullYear() + 2;
  const catalogOnly = await ctx.ok('POST', '/api/pharmacy/medicine-list', { brandName: 'CatalogOnlyDemo', genericName: 'CatalogOnlyDemo' }, 201);
  const withoutStock = await ctx.ok('GET', '/api/pharmacy/inventory/catalog-without-stock?search=CatalogOnlyDemo');
  assert.ok(withoutStock.some((medicine: { id: number }) => medicine.id === catalogOnly.id), 'Price List medicines without stock appear in billing search');
  await ctx.ok('POST', '/api/pharmacy/inventory/receipts', { medicationId: catalogOnly.id, batchNumber: 'CATALOG-TEST', expiryDate: `${year}-12-31`, purchasePrice: 1, sellingPrice: 2, quantity: 2, reorderLevel: 0 }, 201);
  assert.ok(!(await ctx.ok('GET', '/api/pharmacy/inventory/catalog-without-stock?search=CatalogOnlyDemo')).some((medicine: { id: number }) => medicine.id === catalogOnly.id), 'A stocked medicine no longer appears in the unstocked list');
  const good = [
    { row: 2, medicineCode: existing.code, batchNumber: 'IMP-EX-1', expiryDate: `31/12/${year}`, quantity: '40', purchasePrice: '2.50', sellingPrice: '₹3.20', reorderLevel: '10' },
    { row: 3, brandName: 'Importol', genericName: 'Importamol', form: 'Tablet', strength: '500 mg', batchNumber: 'IMP-NEW-1', expiryDate: `06/${year}`, quantity: 100, purchasePrice: 1, sellingPrice: 1.5, storageLocation: 'Rack B', hsnCode: '3004 90', gstRate: '12%' },
    { row: 4, brandName: 'importol', strength: '500 MG', genericName: 'Importamol', form: 'Tablet', batchNumber: 'IMP-NEW-2', expiryDate: `${year}-08-31`, quantity: 20, purchasePrice: 1, sellingPrice: 1.5 },
  ];
  const bad = [
    // A missing generic name no longer blocks (the product name is used); a row with no medicine name still does.
    { row: 5, genericName: 'Something', form: 'Syrup', batchNumber: 'X1', expiryDate: `31/12/${year}`, quantity: 5, purchasePrice: 10, sellingPrice: 12 },
    { row: 6, medicineCode: existing.code, batchNumber: 'IMP-OLD', expiryDate: '01/01/2020', quantity: 5, purchasePrice: 1, sellingPrice: 2 },
    { row: 7, medicineCode: existing.code, batchNumber: 'IMP-EX-1', expiryDate: `31/12/${year}`, quantity: 2.5, purchasePrice: 5, sellingPrice: 4 },
  ];

  const preview = await ctx.ok('POST', '/api/pharmacy/inventory/import', { rows: [...good, ...bad] });
  assert.equal(preview.committed, false);
  assert.equal(preview.summary.rows, 6);
  assert.equal(preview.summary.errors, 3);
  assert.equal(preview.summary.newMedicines, 1, 'Same brand + strength in two rows is one new medicine');
  const byRow = (n: number) => preview.rows.find((r: { row: number }) => r.row === n);
  assert.equal(byRow(2).status, 'ok'); assert.equal(byRow(2).isNewMedicine, false); assert.equal(byRow(2).sellingPrice, 3.2);
  assert.equal(byRow(3).expiryDate, `${year}-06-30`);
  assert.match(byRow(5).message, /Medicine name is missing/);
  assert.match(byRow(6).message, /Already expired/);
  // A repeated batch label and a low MRP are only noted now (old stock reports have both); a fractional quantity is still an error.
  assert.match(byRow(7).message, /whole number/); assert.doesNotMatch(byRow(7).message, /listed twice|MRP is lower/);
  const [{ n: beforeNew }] = await ctx.dataSource.query("SELECT COUNT(*) AS n FROM medications WHERE brand_name = 'Importol'");
  assert.equal(Number(beforeNew), 0, 'Preview saves nothing');

  const refused = await ctx.request('POST', '/api/pharmacy/inventory/import', { commit: true, rows: [...good, ...bad] });
  assert.equal(refused.status, 422, 'Commit with bad rows is refused');
  const [{ n: afterRefused }] = await ctx.dataSource.query("SELECT COUNT(*) AS n FROM inventory_batches WHERE batch_number LIKE 'IMP-%'");
  assert.equal(Number(afterRefused), 0, 'Nothing saved when any row is bad');

  const done = await ctx.ok('POST', '/api/pharmacy/inventory/import', { commit: true, reference: 'INV-IMPORT-1', rows: good }, 201);
  assert.equal(done.committed, true); assert.equal(done.summary.units, 160); assert.equal(done.summary.value, 220);
  const meds = await ctx.dataSource.query("SELECT id, medicine_code AS code, generic_name AS generic, form, strength, hsn_code AS hsn, gst_rate AS gst FROM medications WHERE brand_name = 'Importol'");
  assert.equal(meds[0].hsn, '300490'); assert.equal(Number(meds[0].gst), 12);
  const badTax = await ctx.ok('POST', '/api/pharmacy/inventory/import', { rows: [{ ...good[0], batchNumber: 'IMP-TAX', hsnCode: '30A', gstRate: '7' }] });
  assert.match(badTax.rows[0].message, /HSN code/); assert.match(badTax.rows[0].message, /GST %/);
  assert.equal(meds.length, 1, 'New medicine added once');
  assert.match(meds[0].code, /^MED-\d{5}$/);
  const batches = await ctx.dataSource.query("SELECT b.batch_number AS batch, b.quantity, b.medication_id AS med, b.storage_location AS loc, b.reorder_level AS reorder FROM inventory_batches b WHERE b.batch_number LIKE 'IMP-%' ORDER BY b.batch_number");
  assert.deepEqual(batches.map((b: { batch: string; quantity: number }) => [b.batch, Number(b.quantity)]), [['IMP-EX-1', 40], ['IMP-NEW-1', 100], ['IMP-NEW-2', 20]]);
  assert.equal(Number(batches[0].med), Number(existing.id)); assert.equal(Number(batches[0].reorder), 10); assert.equal(batches[1].loc, 'Rack B');
  const [{ n: receipts }] = await ctx.dataSource.query("SELECT COUNT(*) AS n FROM stock_transactions WHERE type = 'receipt' AND reference = 'INV-IMPORT-1'");
  assert.equal(Number(receipts), 3, 'Each row is a stock receipt movement');

  // Importing the same batch again tops it up; the same batch with another expiry is refused.
  await ctx.ok('POST', '/api/pharmacy/inventory/import', { commit: true, rows: [{ ...good[0], quantity: 5 }] }, 201);
  const [{ q }] = await ctx.dataSource.query("SELECT quantity AS q FROM inventory_batches WHERE batch_number = 'IMP-EX-1'");
  assert.equal(Number(q), 45);
  const clash = await ctx.ok('POST', '/api/pharmacy/inventory/import', { rows: [{ ...good[0], expiryDate: `30/11/${year}` }] });
  assert.match(clash.rows[0].message, /already in stock with expiry/);

  // Patient-wise dispense: several prescribed medicines at once, earliest-expiry batches first, all or nothing.
  const patient = await ctx.ok('POST', '/api/patients', { firstName: 'Dispense', lastName: 'Check', gender: 'male', ageYears: 40, createVisit: false, contact: { mobileNumber: '9876500077' } }, 201);
  const other = await ctx.ok('POST', '/api/patients', { firstName: 'Other', lastName: 'Check', gender: 'female', ageYears: 30, createVisit: false, contact: { mobileNumber: '9876500078' } }, 201);
  const addRx = async (patientId: number, medicationId: number, name: string, quantity: number) => {
    const result = await ctx.dataSource.query("INSERT INTO prescriptions (patient_id, medication_id, medicine_name, dosage, frequency, duration_days, quantity_prescribed, route, status) VALUES (?, ?, ?, '1 tab', 'TDS', 5, ?, 'oral', 'active')", [patientId, medicationId, name, quantity]);
    return Number(result.insertId);
  };
  const rxA = await addRx(patient.id, Number(meds[0].id), 'Importol 500 mg', 115);
  const rxB = await addRx(patient.id, Number(existing.id), existing.brand, 5);
  const rxOther = await addRx(other.id, Number(meds[0].id), 'Importol 500 mg', 2);
  const pending = await ctx.ok('GET', '/api/pharmacy/prescriptions/pending-dispense');
  const pendingA = pending.find((r: { id: number }) => r.id === rxA);
  assert.equal(pendingA.inStock, 120); assert.equal(pendingA.unitPrice, 1.5); assert.equal(pendingA.frequency, 'TDS'); assert.equal(pendingA.remainingQuantity, 115);
  const path = '/api/pharmacy/inventory/dispense-prescriptions';
  assert.equal((await ctx.request('POST', path, { patientId: patient.id, items: [{ prescriptionId: rxOther, quantity: 1 }] })).status, 422, "Another patient's prescription is refused");
  assert.equal((await ctx.request('POST', path, { patientId: patient.id, items: [{ prescriptionId: rxA, quantity: 116 }] })).status, 422, 'More than prescribed is refused');
  assert.equal((await ctx.request('POST', path, { patientId: patient.id, items: [{ prescriptionId: rxA, quantity: 10 }, { prescriptionId: rxA, quantity: 1 }] })).status, 422, 'Same line twice is refused');
  const [{ q: beforeB }] = await ctx.dataSource.query("SELECT quantity AS q FROM inventory_batches WHERE batch_number = 'IMP-EX-1'");
  const tooMuch = await ctx.request('POST', path, { patientId: patient.id, items: [{ prescriptionId: rxB, quantity: 5 }, { prescriptionId: rxA, quantity: 115 }] });
  assert.equal(tooMuch.status, 201, 'Enough stock across two batches');
  const lines = tooMuch.data.lines.filter((l: { prescriptionId: number }) => l.prescriptionId === rxA);
  assert.deepEqual(lines.map((l: { batchNumber: string; quantity: number }) => [l.batchNumber, l.quantity]), [['IMP-NEW-1', 100], ['IMP-NEW-2', 15]], 'Earliest expiry used first, then the next batch');
  assert.equal(tooMuch.data.total, Number((115 * 1.5 + tooMuch.data.lines.filter((l: { prescriptionId: number }) => l.prescriptionId === rxB).reduce((t: number, l: { amount: number }) => t + l.amount, 0)).toFixed(2)));
  const [{ q: afterB }] = await ctx.dataSource.query("SELECT quantity AS q FROM inventory_batches WHERE batch_number = 'IMP-EX-1'");
  assert.ok(Number(afterB) <= Number(beforeB), 'Stock reduced');
  const stillPending = (await ctx.ok('GET', '/api/pharmacy/prescriptions/pending-dispense')).map((r: { id: number }) => r.id);
  assert.ok(!stillPending.includes(rxA) && !stillPending.includes(rxB) && stillPending.includes(rxOther), 'Fully given lines leave the list');
  const short = await ctx.request('POST', path, { patientId: other.id, items: [{ prescriptionId: rxOther, quantity: 2 }] });
  assert.equal(short.status, 201, 'Remaining 5 units of IMP-NEW-2 cover 2');
  const rxC = await addRx(other.id, Number(meds[0].id), 'Importol 500 mg', 50);
  const none = await ctx.request('POST', path, { patientId: other.id, items: [{ prescriptionId: rxC, quantity: 50 }] });
  assert.equal(none.status, 422); assert.match(String(none.message), /only 3 in stock/);
  const [{ moves }] = await ctx.dataSource.query('SELECT COUNT(*) AS moves FROM stock_transactions WHERE prescription_id = ?', [rxC]);
  assert.equal(Number(moves), 0, 'Nothing given when stock is short');

  // Dispense and bill in one step: the bill lists each batch; stock movements carry the bill number so it can be reprinted.
  await ctx.ok('POST', '/api/pharmacy/inventory/import', { commit: true, rows: [{ row: 2, medicineCode: meds[0].code, batchNumber: 'IMP-BILL', expiryDate: `31/12/${year}`, quantity: 30, purchasePrice: 1, sellingPrice: 1.5 }] }, 201);
  const rxBill = await addRx(other.id, Number(meds[0].id), 'Importol 500 mg', 10);
  await ctx.ok('PATCH', `/api/pharmacy/medications/${meds[0].id}/barcode`, { barcode: '9876543210123' });
  const barcodeResults = await ctx.ok('GET', '/api/pharmacy/inventory/worklist?page=1&pageSize=10&search=9876543210123');
  assert.ok(barcodeResults.items.some((row: { medicationId: number }) => Number(row.medicationId) === Number(meds[0].id)), 'Inventory search finds a medicine by barcode');
  const availableResults = await ctx.ok('GET', '/api/pharmacy/inventory/worklist?page=1&pageSize=10&available=true&search=9876543210123');
  assert.ok(availableResults.items.length > 0 && availableResults.items.every((row: { quantity: number; isQuarantined: boolean }) => row.quantity > 0 && !row.isQuarantined), 'Billing search returns available stock');
  const summaryBeforeBill = await ctx.ok('GET', '/api/pharmacy/bills/summary');
  const billed = await ctx.ok('POST', path, { patientId: other.id, items: [{ prescriptionId: rxBill, quantity: 10 }], bill: { method: 'upi', amountReceived: 10, reference: 'UPI-1' } }, 201);
  assert.ok(billed.invoice?.invoiceNumber, 'A bill is created');
  assert.equal(billed.invoice.total, 15); assert.equal(billed.invoice.paidAmount, 10); assert.equal(billed.invoice.balanceAmount, 5); assert.equal(billed.invoice.status, 'partially_paid');
  const summaryAfterBill = await ctx.ok('GET', '/api/pharmacy/bills/summary');
  assert.equal(summaryAfterBill.bills, summaryBeforeBill.bills + 1);
  assert.equal(summaryAfterBill.sales, summaryBeforeBill.sales + 15, 'Sales count the bill total, not the payment');
  const recent = await ctx.ok('GET', '/api/pharmacy/bills/recent?page=1');
  assert.ok(recent.some((bill: { id: number }) => bill.id === billed.invoice.id));
  assert.equal((await ctx.request('GET', '/api/pharmacy/bills/recent?page=0')).status, 422);
  const [directBatch] = await ctx.dataSource.query("SELECT id, quantity FROM inventory_batches WHERE medication_id = ? AND quantity > 0 AND is_active = 1 AND is_quarantined = 0 AND expiry_date >= CURRENT_DATE() ORDER BY expiry_date, id LIMIT 1", [meds[0].id]);
  const beforeDirect = Number(directBatch.quantity);
  const direct = await ctx.ok('POST', '/api/pharmacy/bills/direct', { patientId: other.id, items: [{ batchId: Number(directBatch.id), quantity: 1 }], method: 'credit', amountReceived: 0 }, 201);
  assert.ok(direct.invoiceNumber);
  const [afterDirect] = await ctx.dataSource.query('SELECT quantity FROM inventory_batches WHERE id = ?', [directBatch.id]);
  assert.equal(Number(afterDirect.quantity), beforeDirect - 1, 'Direct billing reduces stock');
  assert.equal((await ctx.ok('GET', `/api/pharmacy/bills/${direct.id}`)).lines.length, 1, 'Direct bill can be retrieved');
  assert.equal((await ctx.request('POST', '/api/pharmacy/bills/direct', { patientId: other.id, items: [{ batchId: Number(directBatch.id), quantity: 1 }], method: 'cash', amountReceived: 999999 })).status, 422);
  const [afterRejected] = await ctx.dataSource.query('SELECT quantity FROM inventory_batches WHERE id = ?', [directBatch.id]);
  assert.equal(Number(afterRejected.quantity), Number(afterDirect.quantity), 'A rejected bill rolls stock back');
  assert.equal((await ctx.request('POST', '/api/pharmacy/bills/direct', { patientId: other.id, items: [{ batchId: Number(directBatch.id), quantity: 1, expectedUnitPrice: 999999 }], method: 'credit', amountReceived: 0 })).status, 409, 'A changed price requires review');
  const [afterPriceConflict] = await ctx.dataSource.query('SELECT quantity FROM inventory_batches WHERE id = ?', [directBatch.id]);
  assert.equal(Number(afterPriceConflict.quantity), Number(afterDirect.quantity), 'A price conflict rolls stock back');
  const directShelfMedicine = await ctx.ok('POST', '/api/pharmacy/medicine-list', { brandName: 'DirectShelfDemo', genericName: 'DirectShelfDemo' }, 201);
  const directShelf = await ctx.ok('POST', '/api/pharmacy/bills/direct', { patientId: other.id, items: [{ medicationId: directShelfMedicine.id, quantity: 2, unitPrice: 7.5 }], method: 'credit', amountReceived: 0 }, 201);
  assert.equal(directShelf.total, 15, 'A Price List medicine can be billed with a supplied price');
  const [unstockedSale] = await ctx.dataSource.query('SELECT medication_id, prescription_id, quantity, unit_price FROM pharmacy_unstocked_sales WHERE invoice_id = ?', [directShelf.id]);
  assert.equal(Number(unstockedSale.medication_id), directShelfMedicine.id);
  assert.equal(unstockedSale.prescription_id, null);
  assert.equal(Number(unstockedSale.quantity), 2);
  const shelfDirectBill = await ctx.ok('GET', `/api/pharmacy/bills/${directShelf.id}`);
  assert.equal(shelfDirectBill.lines[0].medicineName, 'DirectShelfDemo');
  assert.equal(shelfDirectBill.lines[0].amount, 15);
  assert.equal((await ctx.request('POST', '/api/pharmacy/bills/direct', { patientId: other.id, items: [{ medicationId: directShelfMedicine.id, quantity: 1, unitPrice: 0 }], method: 'credit', amountReceived: 0 })).status, 422);
  assert.equal((await ctx.request('POST', '/api/pharmacy/bills/direct', { patientId: other.id, items: [{ medicationId: Number(meds[0].id), quantity: 1, unitPrice: 2 }], method: 'credit', amountReceived: 0 })).status, 409, 'Available stock cannot be bypassed');
  const [{ refs }] = await ctx.dataSource.query("SELECT COUNT(*) AS refs FROM stock_transactions WHERE type = 'dispense' AND prescription_id = ? AND reference = ?", [rxBill, billed.invoice.invoiceNumber]);
  assert.ok(Number(refs) >= 1, 'Stock movements point to the bill');
  const reprint = await ctx.ok('GET', `/api/pharmacy/bills/${billed.invoice.id}`);
  assert.equal(reprint.lines.reduce((t: number, l: { quantity: number }) => t + l.quantity, 0), 10);
  assert.equal(reprint.lines[0].hsnCode, '300490'); assert.equal(reprint.lines[0].gstRate, 12);
  assert.equal(reprint.payments[0].method, 'upi');
  const credit = await ctx.ok('POST', path, { patientId: other.id, items: [{ prescriptionId: await addRx(other.id, Number(meds[0].id), 'Importol 500 mg', 2), quantity: 2 }], bill: { method: 'credit', amountReceived: 999 } }, 201);
  assert.equal(credit.invoice.paidAmount, 0, 'Credit bill records no payment'); assert.equal(credit.invoice.status, 'open');
  assert.equal((await ctx.request('GET', `/api/pharmacy/bills/${credit.invoice.id + 1000}`)).status, 404);
  const [{ invBefore }] = await ctx.dataSource.query("SELECT COUNT(*) AS invBefore FROM invoices");
  const short2 = await ctx.request('POST', path, { patientId: other.id, items: [{ prescriptionId: rxC, quantity: 50 }], bill: { method: 'cash', amountReceived: 1 } });
  assert.equal(short2.status, 422);
  const [{ invAfter }] = await ctx.dataSource.query("SELECT COUNT(*) AS invAfter FROM invoices");
  assert.equal(Number(invAfter), Number(invBefore), 'No bill when dispensing fails');

  // Shelf has it but the system shows no stock: billed at a typed rate, stock untouched, listed for correction.
  assert.equal((await ctx.request('POST', path, { patientId: other.id, items: [{ prescriptionId: rxC, quantity: 50, withoutStock: true }] })).status, 422, 'A rate is required');
  assert.equal((await ctx.request('POST', path, { patientId: other.id, items: [{ prescriptionId: rxC, quantity: 51, withoutStock: true, unitPrice: 2 }] })).status, 422, 'Not more than prescribed');
  const stockBefore = Number((await ctx.dataSource.query('SELECT SUM(quantity) AS q FROM inventory_batches WHERE medication_id = ?', [meds[0].id]))[0].q);
  const shelf = await ctx.ok('POST', path, { patientId: other.id, items: [{ prescriptionId: rxC, quantity: 50, withoutStock: true, unitPrice: 2 }], bill: { method: 'upi', amountReceived: 100, reference: 'UPI-SHELF' } }, 201);
  assert.equal(shelf.invoice.total, 100, 'Billed at the typed rate');
  assert.equal(Number((await ctx.dataSource.query('SELECT SUM(quantity) AS q FROM inventory_batches WHERE medication_id = ?', [meds[0].id]))[0].q), stockBefore, 'Stock not touched');
  assert.ok(!(await ctx.ok('GET', '/api/pharmacy/prescriptions/pending-dispense')).some((r: { id: number }) => r.id === rxC), 'Given from the shelf, so no longer waiting');
  const shelfBill = await ctx.ok('GET', `/api/pharmacy/bills/${shelf.invoice.id}`);
  assert.equal(shelfBill.lines.length, 1); assert.equal(shelfBill.lines[0].batchNumber, '—'); assert.equal(shelfBill.lines[0].quantity, 50);
  const openShelf = await ctx.ok('GET', '/api/pharmacy/unstocked-sales');
  const shelfRow = openShelf.find((r: { invoiceNumber: string }) => r.invoiceNumber === shelf.invoice.invoiceNumber);
  assert.ok(shelfRow && shelfRow.quantity === 50 && shelfRow.unitPrice === 2, 'Listed under sold without stock');
  await ctx.ok('POST', `/api/pharmacy/unstocked-sales/${shelfRow.id}/resolve`, { note: 'Stock entered' });
  assert.ok(!(await ctx.ok('GET', '/api/pharmacy/unstocked-sales')).some((r: { id: number }) => r.id === shelfRow.id), 'Marked done leaves the list');
  assert.equal((await ctx.request('POST', `/api/pharmacy/unstocked-sales/${shelfRow.id}/resolve`, {})).status, 404);

  // Return + refund: the bill goes down by the returned lines, overpaid money is refunded, medicines go back to their batch.
  const returnable = await ctx.ok('GET', `/api/billing/invoices/${billed.invoice.id}/returns`);
  const firstLine = returnable.items[0];
  assert.equal(firstLine.returnableQuantity, firstLine.quantity);
  const batchNo = String(firstLine.description).split(' · Batch ')[1];
  const [{ q: batchBefore }] = await ctx.dataSource.query('SELECT quantity AS q FROM inventory_batches WHERE batch_number = ?', [batchNo]);
  const retPath = `/api/billing/invoices/${billed.invoice.id}/returns`;
  assert.equal((await ctx.request('POST', retPath, { lines: [{ invoiceItemId: firstLine.id, quantity: firstLine.quantity + 1 }], reason: 'Too many', method: 'upi' })).status, 422, 'Cannot return more than billed');
  assert.equal((await ctx.request('POST', retPath, { lines: [{ invoiceItemId: firstLine.id, quantity: 1 }], reason: '', method: 'upi' })).status, 422, 'A reason is required');
  // Bill: 10 × 1.50 = 15, paid 10. Returning 4 (₹6) makes it 9, so ₹1 is refunded and nothing is due.
  // The 10 units may be split across batches (one bill line per batch); take 4 units from the lines in order.
  let toReturn = 4;
  const retLines = returnable.items.flatMap((i: { id: number; quantity: number }) => { const q = Math.min(toReturn, i.quantity); toReturn -= q; return q > 0 ? [{ invoiceItemId: i.id, quantity: q }] : []; });
  const firstTaken = retLines[0].quantity;
  const ret = await ctx.ok('POST', retPath, { lines: retLines, reason: 'Patient returned unused strips', method: 'upi', referenceNumber: 'UPI-REF-1' }, 201);
  assert.match(ret.returnNumber, /^RET/);
  assert.equal(ret.returnedAmount, 6); assert.equal(ret.refundedAmount, 1);
  assert.equal(ret.invoice.total, 9); assert.equal(ret.invoice.paidAmount, 9); assert.equal(ret.invoice.balanceAmount, 0); assert.equal(ret.invoice.status, 'paid');
  const [{ q: batchAfter }] = await ctx.dataSource.query('SELECT quantity AS q FROM inventory_batches WHERE batch_number = ?', [batchNo]);
  assert.equal(Number(batchAfter), Number(batchBefore) + firstTaken, 'Returned medicines are back in their batch');
  const [{ r: refundRows }] = await ctx.dataSource.query('SELECT COALESCE(SUM(amount),0) AS r FROM refunds WHERE invoice_id = ?', [billed.invoice.id]);
  assert.equal(Number(refundRows), 1, 'The refund is recorded against the payment');
  const after = await ctx.ok('GET', retPath);
  assert.equal(after.items[0].returnableQuantity, firstLine.quantity - firstTaken); assert.equal(after.returns.length, 1);
  // A credit bill (nothing paid): returning everything just clears what is owed, no money goes out.
  const creditItems = (await ctx.ok('GET', `/api/billing/invoices/${credit.invoice.id}/returns`)).items;
  const cleared = await ctx.ok('POST', `/api/billing/invoices/${credit.invoice.id}/returns`, { lines: creditItems.map((i: { id: number; quantity: number }) => ({ invoiceItemId: i.id, quantity: i.quantity })), reason: 'Not taken', method: 'cash' }, 201);
  assert.equal(cleared.refundedAmount, 0); assert.equal(cleared.invoice.total, 0); assert.equal(cleared.invoice.balanceAmount, 0);

  // A billing-software stock report: no generic name / form columns, some rows without batch or expiry,
  // one unreadable expiry. Defaults are noted on each row; the good rows import and the bad one is left out.
  const reportRows = [
    { row: 7, medicineCode: 'SV-41190', brandName: 'SVTEST AB GEL', expiryDate: '46966', quantity: '5', purchasePrice: '0', sellingPrice: '230' },
    { row: 9, medicineCode: 'SV-41057', brandName: 'SVTEST ACCEGERMINA ORAL SUSPENSION', batchNumber: 'PL25056', expiryDate: '46661', quantity: '10', purchasePrice: '0', sellingPrice: '55.88', storageLocation: 'STORE' },
    { row: 11, medicineCode: 'SV-29251', brandName: 'SVTEST BLOOD TEST {25.00}', batchNumber: '***', quantity: '25', purchasePrice: '14', sellingPrice: '50' },
    { row: 13, medicineCode: 'SV-99999', brandName: 'SVTEST DOLO 650 TAB', batchNumber: 'X1', expiryDate: '4.8E+4', quantity: '3', purchasePrice: '1', sellingPrice: '2' },
    // Same batch label again with another expiry and a sale price below cost: imported with notes.
    { row: 15, medicineCode: 'SV-41057', brandName: 'SVTEST ACCEGERMINA ORAL SUSPENSION', batchNumber: 'PL25056', expiryDate: '46700', quantity: '4', purchasePrice: '60', sellingPrice: '55.88' },
  ];
  const checkedReport = await ctx.ok('POST', '/api/pharmacy/inventory/import', { rows: reportRows }) as { summary: { rows: number; errors: number }; rows: Array<{ row: number; status: string; message: string; batchNumber: string; expiryDate: string }> };
  const reportRow = new Map(checkedReport.rows.map((r) => [r.row, r]));
  assert.equal(reportRow.get(7)!.status, 'ok'); assert.match(reportRow.get(7)!.message, /form: gel/); assert.match(reportRow.get(7)!.message, /generic name = product name/);
  assert.match(reportRow.get(7)!.batchNumber, /^NB-SV-41190-\d{4}-\d{2}$/, 'Missing batch is made from code + expiry month');
  assert.match(reportRow.get(9)!.message, /form: suspension/);
  assert.equal(reportRow.get(11)!.status, 'ok'); assert.equal(reportRow.get(11)!.expiryDate, '2099-12-31', 'No expiry = non-expiring'); assert.match(reportRow.get(11)!.batchNumber, /^NB-SV-29251-NOEXP$/, '"***" means no batch');
  assert.equal(reportRow.get(13)!.status, 'error'); assert.match(reportRow.get(13)!.message, /not understood/);
  assert.equal(reportRow.get(15)!.status, 'ok'); assert.equal(reportRow.get(15)!.batchNumber, 'PL25056-2', 'A repeated batch label becomes its own batch');
  assert.match(reportRow.get(15)!.message, /check price/);
  assert.equal((await ctx.request('POST', '/api/pharmacy/inventory/import', { rows: reportRows, commit: true })).status, 422, 'Without skipping, a bad row still blocks the import');
  const skipped = await ctx.ok('POST', '/api/pharmacy/inventory/import', { rows: reportRows, commit: true, skipErrors: true, reference: 'SV stock report' }, 201) as { committed: boolean; summary: { errors: number; units: number } };
  assert.equal(skipped.committed, true); assert.equal(skipped.summary.errors, 1); assert.equal(skipped.summary.units, 44, 'Only the good rows are counted');
  const imported = await ctx.dataSource.query("SELECT m.brand_name AS name, m.form, m.generic_name AS generic, b.batch_number AS batch, b.quantity FROM medications m JOIN inventory_batches b ON b.medication_id = m.id WHERE m.brand_name LIKE 'SVTEST %' ORDER BY m.brand_name");
  assert.deepEqual([...new Set(imported.map((r: { name: string }) => r.name))], ['SVTEST AB GEL', 'SVTEST ACCEGERMINA ORAL SUSPENSION', 'SVTEST BLOOD TEST {25.00}'], 'The bad row was left out');
  assert.deepEqual(imported.filter((r: { name: string }) => r.name.includes('ACCEGERMINA')).map((r: { batch: string }) => r.batch).sort(), ['PL25056', 'PL25056-2'], 'Two lots of one medicine, two batches');
  assert.equal(imported[0].form, 'gel'); assert.equal(imported[0].generic, 'SVTEST AB GEL');
  assert.equal(imported.find((r: { name: string }) => r.name.includes('BLOOD TEST')).form, 'other', 'Unknown form is "other"');

  // Replace mode (today's full stock from the pharmacy software): quantities are set, not added; batches missing from the sheet go to 0.
  const snapshot = [
    { row: 2, medicineCode: 'SV-41190', brandName: 'SVTEST AB GEL', expiryDate: '46966', quantity: '2', purchasePrice: '0', sellingPrice: '230' },
  ];
  const qtyOf = async (name: string) => Number((await ctx.dataSource.query('SELECT COALESCE(SUM(b.quantity),0) AS q FROM inventory_batches b JOIN medications m ON m.id = b.medication_id WHERE m.brand_name = ?', [name]))[0].q);
  const replaced = await ctx.ok('POST', '/api/pharmacy/inventory/import', { rows: snapshot, commit: true, mode: 'replace', reference: 'Stock count' }, 201);
  assert.equal(await qtyOf('SVTEST AB GEL'), 2, 'Replace sets the quantity to the sheet (5 became 2, not 7)');
  assert.equal(await qtyOf('SVTEST BLOOD TEST {25.00}'), 0, 'A batch not in the sheet is set to 0');
  assert.ok(replaced.summary.zeroedBatches >= 1);
  const [{ n: adjustments }] = await ctx.dataSource.query("SELECT COUNT(*) AS n FROM stock_transactions WHERE type = 'adjustment' AND reference = 'Stock count'");
  assert.ok(Number(adjustments) >= 2, 'Each change is recorded as a stock-count adjustment');
  await ctx.ok('POST', '/api/pharmacy/inventory/import', { rows: snapshot, commit: true, mode: 'replace' }, 201);
  assert.equal(await qtyOf('SVTEST AB GEL'), 2, 'Loading the same sheet again changes nothing');

  ctx.asLimitedUser();
  assert.equal((await ctx.request('POST', path, { patientId: other.id, items: [{ prescriptionId: rxC, quantity: 1 }] })).status, 403);
  assert.equal((await ctx.request('POST', '/api/pharmacy/inventory/import', { rows: good })).status, 403);
  assert.equal((await ctx.request('POST', retPath, { lines: [{ invoiceItemId: firstLine.id, quantity: 1 }], reason: 'No access', method: 'upi' })).status, 403);
}
