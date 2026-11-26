// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sheetToImportRows } from '../src/features/pharmacy/stockImport.ts';

/** Shaped like a billing-software "Stock Report": title lines, headings on row 6, Sub Total / Grand Total rows. */
const report = [
  ['SV AGENCIES'], ['No.189, Velachery, Chennai'], ['Stock Report of Nov2026'], ['Report Generated On : 23/11/26'], [],
  ['Product Code', 'Batch Description', 'Product Name', 'Pack', 'Location', 'Rack', 'Expiry Date', 'Stock', 'Purchase Price', 'Sale Price', 'MRP'],
  ['41190', '', 'AB GEL', '', '', '', '46966', '5', '0', '230', '230'],
  ['Sub Total', '', 'AB GEL', '', '', '', '', '5', '', '', ''],
  ['41057', 'PL25056', 'ACCEGERMINA ORAL SUSPENSION', '', 'STORE', 'R2', '46661', '10', '0', '55.88', '55.88'],
  ['Sub Total', '', 'ACCEGERMINA ORAL SUSPENSION', '', '', '', '', '10', '', '', ''],
  ['41193', '', 'COTTON ROLL', '', '', '', '', '3', '10', '20', '20'],
  ['41193', '', 'COTTON ROLL', '', '', '', '', '4', '10', '20', '20'],
  ['Sub Total', '', 'COTTON ROLL', '', '', '', '', '7', '', '', ''],
  ['Grand Total', '', '', '', '', '', '', '22', '', '', ''],
];

test('a billing-software stock report is read: headings found below title lines, total rows skipped', () => {
  const parsed = sheetToImportRows(report);
  assert.deepEqual(parsed.missing, [], 'Batch Description counts as the batch column; nothing required is missing');
  assert.equal(parsed.columns.batchNumber, 'Batch Description');
  assert.equal(parsed.columns.sellingPrice, 'Sale Price', 'Sale Price is used (it comes before MRP)');
  assert.equal(parsed.rows.length, 3, 'Sub Total and Grand Total rows are not stock; repeated rows are merged');
  assert.deepEqual(parsed.rows.map((r) => r.brandName), ['AB GEL', 'ACCEGERMINA ORAL SUSPENSION', 'COTTON ROLL']);
  assert.equal(parsed.rows[0].row, 7, 'Row numbers match the Excel row');
  assert.equal(parsed.rows[0].expiryDate, '46966', 'Excel date number passed through for the server to read');
});

test('Location and Rack are combined into one storage place', () => {
  const row = sheetToImportRows(report).rows[1];
  assert.equal(row.storageLocation, 'STORE / R2');
});

test('the same item and batch listed twice becomes one row with the quantities added', () => {
  const cotton = sheetToImportRows(report).rows[2];
  assert.equal(cotton.quantity, '7');
  assert.equal(cotton.batchNumber, undefined, 'No batch in the sheet: the server makes one');
});
