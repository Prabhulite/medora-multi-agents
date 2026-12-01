import type { SheetRows } from '../../lib/spreadsheet';

export type ImportField = 'medicineCode' | 'brandName' | 'genericName' | 'form' | 'strength' | 'unit' | 'batchNumber' | 'expiryDate' | 'quantity' | 'purchasePrice' | 'sellingPrice' | 'reorderLevel' | 'storageLocation' | 'hsnCode' | 'gstRate';
export type ImportRow = { row: number } & Partial<Record<ImportField, string>>;

/** Template columns, in order. The header text is what staff see in Excel. */
export const TEMPLATE_COLUMNS: Array<{ field: ImportField; header: string; width: number; required?: boolean }> = [
  { field: 'medicineCode', header: 'Medicine code (optional)', width: 22 },
  { field: 'brandName', header: 'Medicine name', width: 26, required: true },
  { field: 'genericName', header: 'Generic name', width: 26 },
  { field: 'form', header: 'Form', width: 12 },
  { field: 'strength', header: 'Strength', width: 12 },
  { field: 'batchNumber', header: 'Batch no', width: 14, required: true },
  { field: 'expiryDate', header: 'Expiry (DD/MM/YYYY)', width: 18, required: true },
  { field: 'quantity', header: 'Quantity', width: 10, required: true },
  { field: 'purchasePrice', header: 'Purchase price', width: 14, required: true },
  { field: 'sellingPrice', header: 'MRP', width: 10, required: true },
  { field: 'reorderLevel', header: 'Reorder level', width: 13 },
  { field: 'storageLocation', header: 'Rack / location', width: 16 },
  { field: 'hsnCode', header: 'HSN code', width: 11 },
  { field: 'gstRate', header: 'GST %', width: 8 },
];

/** Common names suppliers and other software use for each column. */
const ALIASES: Record<ImportField, string[]> = {
  medicineCode: ['medicinecode', 'code', 'itemcode', 'productcode', 'drugcode', 'sku'],
  brandName: ['medicinename', 'medicine', 'brandname', 'brand', 'itemname', 'item', 'productname', 'product', 'drugname', 'drug', 'name', 'description'],
  genericName: ['genericname', 'generic', 'composition', 'salt', 'content', 'molecule'],
  form: ['form', 'dosageform', 'type', 'category'],
  strength: ['strength', 'dose', 'potency'],
  unit: ['unit', 'uom', 'pack', 'packing', 'packsize'],
  batchNumber: ['batchno', 'batch', 'batchnumber', 'lotno', 'lot', 'batchdescription', 'batchdesc', 'batchdetails', 'batchcode'],
  expiryDate: ['expiry', 'expirydate', 'exp', 'expdate', 'expiredate', 'expiry date'],
  quantity: ['quantity', 'qty', 'stock', 'closingstock', 'units', 'receivedqty'],
  purchasePrice: ['purchaseprice', 'purchaserate', 'rate', 'cost', 'costprice', 'ptr', 'pprice', 'buyingprice'],
  sellingPrice: ['mrp', 'sellingprice', 'saleprice', 'salesrate', 'price', 'sellingrate'],
  reorderLevel: ['reorderlevel', 'reorder', 'minstock', 'minimumstock', 'minqty'],
  storageLocation: ['racklocation', 'rack', 'location', 'storagelocation', 'shelf', 'bin'],
  hsnCode: ['hsncode', 'hsn', 'hsnsac', 'hsncodes'],
  gstRate: ['gst', 'gstrate', 'gstpercent', 'tax', 'taxrate', 'gstpct'],
};

const normalise = (header: string) => header.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z]/g, '');

export function matchHeader(header: string): ImportField | null {
  const key = normalise(header);
  if (!key) return null;
  for (const [field, names] of Object.entries(ALIASES) as Array<[ImportField, string[]]>) if (names.some((n) => n.replace(/[^a-z]/g, '') === key)) return field;
  return null;
}

/** Finds the header row (first row within the top 10 naming at least 3 known columns) and turns the rest into import rows. */
export function sheetToImportRows(sheet: SheetRows): { rows: ImportRow[]; columns: Partial<Record<ImportField, string>>; missing: string[] } {
  let headerIndex = -1;
  let mapping: Array<ImportField | null> = [];
  for (let i = 0; i < Math.min(sheet.length, 10); i += 1) {
    const candidate = sheet[i].map((cell) => matchHeader(String(cell ?? '')));
    if (candidate.filter(Boolean).length >= 3) { headerIndex = i; mapping = candidate; break; }
  }
  if (headerIndex < 0) return { rows: [], columns: {}, missing: TEMPLATE_COLUMNS.filter((c) => c.required).map((c) => c.header) };
  const columns: Partial<Record<ImportField, string>> = {};
  mapping.forEach((field, i) => {
    if (!field) return;
    const header = String(sheet[headerIndex][i]).trim();
    // Location + Rack (two columns, one storage place) are both kept: "STORE / R2".
    if (field === 'storageLocation' && columns[field]) columns[field] = `${columns[field]} + ${header}`;
    else if (!columns[field]) columns[field] = header;
  });
  const rows: ImportRow[] = [];
  for (let i = headerIndex + 1; i < sheet.length; i += 1) {
    const cells = sheet[i];
    if (!cells.some((cell) => String(cell ?? '').trim() !== '')) continue;
    // Stock reports print "Sub Total" after each product and "Grand Total" at the end: not stock rows.
    if (cells.slice(0, 3).some((cell) => TOTAL_ROW.test(String(cell ?? '').trim()))) continue;
    const row: ImportRow = { row: i + 1 };
    mapping.forEach((field, c) => {
      if (!field) return;
      const value = String(cells[c] ?? '').trim();
      if (!value) return;
      if (field === 'storageLocation' && row[field]) row[field] = `${row[field]} / ${value}`;
      else if (row[field] === undefined) row[field] = value;
    });
    if (!row.brandName && !row.medicineCode) continue;
    rows.push(row);
  }
  const missing = TEMPLATE_COLUMNS.filter((c) => c.required && !columns[c.field] && !OPTIONAL_FOR_REPORTS.has(c.field)).map((c) => c.header);
  return { rows: mergeRepeats(rows), columns, missing };
}

export type MedicineNameRow = { row: number; brandName: string; genericName?: string; form?: string; strength?: string; medicineCode?: string };

/**
 * Names-only reading for the doctors' medicine list: the header row is the first (of the top 10) with a medicine-name
 * column. Any stock sheet works too; batch, quantity and price columns are ignored.
 */
export function sheetToMedicineNames(sheet: SheetRows): { rows: MedicineNameRow[]; nameColumn: string | null } {
  for (let i = 0; i < Math.min(sheet.length, 10); i += 1) {
    const mapping = sheet[i].map((cell) => matchHeader(String(cell ?? '')));
    const nameAt = mapping.indexOf('brandName');
    if (nameAt < 0) continue;
    const col = (field: ImportField) => mapping.indexOf(field);
    const rows: MedicineNameRow[] = [];
    const seen = new Set<string>();
    for (let r = i + 1; r < sheet.length; r += 1) {
      const cells = sheet[r];
      const get = (field: ImportField) => { const c = col(field); return c < 0 ? undefined : String(cells[c] ?? '').trim() || undefined; };
      const brandName = get('brandName');
      if (!brandName || TOTAL_ROW.test(brandName)) continue;
      const strength = get('strength');
      const key = `${brandName}|${strength ?? ''}`.toLowerCase();
      if (seen.has(key)) continue; // stock sheets list one row per batch
      seen.add(key);
      rows.push({ row: r + 1, brandName, genericName: get('genericName'), form: get('form'), strength, medicineCode: get('medicineCode') });
    }
    return { rows, nameColumn: String(sheet[i][nameAt]).trim() };
  }
  return { rows: [], nameColumn: null };
}

const TOTAL_ROW =/^(sub\s*-?\s*total|grand\s*total|total|totals)$/i;
/** A stock report may have no batch or expiry column (Medora then makes a batch / treats items as non-expiring). */
const OPTIONAL_FOR_REPORTS = new Set<ImportField>(['batchNumber', 'expiryDate']);

/** The same item, batch, expiry and prices listed twice becomes one row with the quantities added. */
function mergeRepeats(rows: ImportRow[]): ImportRow[] {
  const byKey = new Map<string, ImportRow>();
  const out: ImportRow[] = [];
  for (const row of rows) {
    const key = [row.medicineCode, row.brandName, row.strength, row.batchNumber, row.expiryDate, row.purchasePrice, row.sellingPrice].map((v) => (v ?? '').toLowerCase()).join('|');
    const first = byKey.get(key);
    const qty = Number(row.quantity), firstQty = Number(first?.quantity);
    if (first && Number.isFinite(qty) && Number.isFinite(firstQty)) { first.quantity = String(firstQty + qty); continue; }
    byKey.set(key, row); out.push(row);
  }
  return out;
}
