// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sheetToMedicineNames } from '../src/features/pharmacy/stockImport.ts';

test('medicine list import reads names from a stock report, one row per medicine', () => {
  const report = [
    ['Stock Report of Nov2026'], [],
    ['Product Code', 'Batch', 'Product Name', 'Expiry Date', 'Stock', 'MRP'],
    ['41190', 'B1', 'AB GEL', '46966', '5', '230'],
    ['41190', 'B2', 'AB GEL', '46999', '3', '230'],
    ['Sub Total', '', 'AB GEL', '', '8', ''],
    ['41057', 'PL25', 'DOLO 650 TAB', '46661', '10', '30'],
    ['', '', '', '', '', ''],
    ['Grand Total', '', '', '', '18', ''],
  ];
  const parsed = sheetToMedicineNames(report);
  assert.equal(parsed.nameColumn, 'Product Name');
  assert.deepEqual(parsed.rows.map((r) => r.brandName), ['AB GEL', 'DOLO 650 TAB'], 'Batches of the same medicine count once; totals skipped');
  assert.equal(parsed.rows[0].medicineCode, '41190');
  assert.equal(parsed.rows[1].row, 7);
});

test('medicine list import uses generic, form and strength when the sheet has them', () => {
  const parsed = sheetToMedicineNames([['Medicine name', 'Generic name', 'Form', 'Strength'], ['Augmentin Duo', 'Amoxicillin + Clavulanic acid', 'tablet', '625 mg'], ['Augmentin Duo', '', 'tablet', '1 g']]);
  assert.equal(parsed.rows.length, 2, 'Different strengths are different medicines');
  assert.deepEqual(parsed.rows[0], { row: 2, brandName: 'Augmentin Duo', genericName: 'Amoxicillin + Clavulanic acid', form: 'tablet', strength: '625 mg', medicineCode: undefined });
});

test('medicine list import reports a sheet without a name column', () => {
  assert.equal(sheetToMedicineNames([['Batch', 'Qty'], ['B1', '4']]).nameColumn, null);
});
