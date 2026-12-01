import type { EntityManager } from 'typeorm';
import { InventoryBatch, Medication } from '../../../database/entities/index.js';
import type { ImportStockRow } from '../validators/inventory.validators.js';

export interface CheckedImportRow {
  row: number; status: 'ok' | 'error'; message: string;
  medicationId: number | null; isNewMedicine: boolean; medicineKey: string; medicineName: string;
  medicineCode: string; brandName: string; genericName: string; form: string; strength: string | null; unit: string | null;
  batchNumber: string; expiryDate: string; quantity: number; purchasePrice: number; sellingPrice: number; reorderLevel: number; storageLocation: string | null; hsnCode: string | null; gstRate: number | null;
}

const text = (value: unknown) => (value === null || value === undefined ? '' : String(value).trim().replace(/\s+/g, ' '));
const money = (value: unknown) => { const t = text(value).replace(/[₹,\s]/g, '').replace(/^rs\.?/i, ''); return t === '' ? NaN : Number(t); };
const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Accepts 2027-03-31, 31/03/2027, 31-03-27, 03/2027, Mar-2027 or an Excel day number; month-only dates mean the month's last day. */
export function parseExpiry(value: unknown): string | null {
  const t = text(value);
  if (!t) return null;
  let y = 0, m = 0, d = 0;
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  let hit: RegExpMatchArray | null;
  if (/^\d{5}(\.\d+)?$/.test(t)) { const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(t)) * 86400000); y = date.getUTCFullYear(); m = date.getUTCMonth() + 1; d = date.getUTCDate(); }
  else if ((hit = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) { y = +hit[1]; m = +hit[2]; d = +hit[3]; }
  else if ((hit = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/))) { d = +hit[1]; m = +hit[2]; y = +hit[3]; }
  else if ((hit = t.match(/^(\d{1,2})[-/.](\d{2,4})$/))) { m = +hit[1]; y = +hit[2]; d = -1; }
  else if ((hit = t.match(/^([a-z]{3})[a-z]*[-/ .,]*(\d{2,4})$/i)) && months.includes(hit[1].toLowerCase())) { m = months.indexOf(hit[1].toLowerCase()) + 1; y = +hit[2]; d = -1; }
  else return null;
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || y < 2000 || y > 2100) return null;
  if (d === -1) d = lastDay(y, m);
  if (d < 1 || d > lastDay(y, m)) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Expiry used for items that have none in the sheet (masks, swabs, test kits): they are kept as non-expiring. */
export const NO_EXPIRY = '2099-12-31';

/** Dosage form read from the product name ("DOLO 650 TAB" → tablet), for stock reports that have no Form column. */
const FORM_WORDS: Array<[RegExp, string]> = [
  [/\b(tab|tabs|tablet|tablets)\b/i, 'tablet'], [/\b(cap|caps|capsule|capsules)\b/i, 'capsule'],
  [/\b(syp|syr|syrup)\b/i, 'syrup'], [/\b(susp|suspension)\b/i, 'suspension'], [/\b(inj|injection|vial|amp|ampoule)\b/i, 'injection'],
  [/\b(eye\s*drops?|e\/d)\b/i, 'eye drops'], [/\b(ear\s*drops?)\b/i, 'ear drops'], [/\b(drops?)\b/i, 'drops'],
  [/\b(oint|ointment)\b/i, 'ointment'], [/\b(cream|crm)\b/i, 'cream'], [/\bgel\b/i, 'gel'], [/\blotion\b/i, 'lotion'],
  [/\b(inhaler|rotacap|respule|respules)\b/i, 'inhaler'], [/\b(spray)\b/i, 'spray'], [/\b(sachet|powder|pwd)\b/i, 'powder'],
  [/\b(soln|solution|liquid)\b/i, 'solution'], [/\b(iv\s*fluid|infusion|ns|rl|dns)\b/i, 'infusion'], [/\b(supp|suppository)\b/i, 'suppository'],
  [/\b(soap|shampoo|wash)\b/i, 'wash'],
];
export function guessForm(name: string): string | null {
  for (const [pattern, form] of FORM_WORDS) if (pattern.test(name)) return form;
  return null;
}

/** Validates every row and matches it to an existing medicine (by code, else brand + strength); unmatched rows become new medicines. */
export async function checkImportRows(manager: EntityManager, rows: ImportStockRow[]): Promise<CheckedImportRow[]> {
  const medications = await manager.getRepository(Medication).find();
  const byCode = new Map(medications.map((m) => [m.medicineCode.toLowerCase(), m]));
  const byName = new Map(medications.map((m) => [`${m.brandName}|${m.strength ?? ''}`.toLowerCase(), m]));
  const batches = await manager.getRepository(InventoryBatch).find({ select: { medicationId: true, batchNumber: true, expiryDate: true } });
  const batchExpiry = new Map(batches.map((b) => [`${b.medicationId}|${b.batchNumber.toLowerCase()}`, b.expiryDate]));
  const today = new Date().toISOString().slice(0, 10);
  const seenBatch = new Set<string>();
  const newCodes = new Map<string, string>();
  const usedCodes = new Set(medications.map((m) => m.medicineCode.toLowerCase()));
  let serial = medications.length;
  const nextCode = () => { let code; do { serial += 1; code = `MED-${String(serial).padStart(5, '0')}`; } while (usedCodes.has(code.toLowerCase())); usedCodes.add(code.toLowerCase()); return code; };

  return rows.map((raw) => {
    const errors: string[] = [];
    // Filled in for stock reports that lack a column; each one is noted on the row so staff can see it.
    const notes: string[] = [];
    const code = text(raw.medicineCode).slice(0, 40);
    const brandName = text(raw.brandName);
    const strength = text(raw.strength) || null;
    let medication = code ? byCode.get(code.toLowerCase()) : undefined;
    if (!medication && brandName) medication = byName.get(`${brandName}|${strength ?? ''}`.toLowerCase());
    if (medication && !medication.isActive) errors.push(`${medication.brandName} is switched off in the medicine list`);
    let genericName = text(raw.genericName) || medication?.genericName || '';
    let form = text(raw.form) || medication?.form || '';
    if (!medication && !genericName && brandName.length >= 2) { genericName = brandName.slice(0, 160); notes.push('generic name = product name'); }
    if (!medication && !form && brandName.length >= 2) { const guessed = guessForm(brandName); form = guessed ?? 'other'; notes.push(guessed ? `form: ${guessed}` : 'form not known (set "other")'); }
    if (!medication) {
      if (brandName.length < 2) errors.push('Medicine name is missing');
      if (brandName.length > 160) errors.push('Medicine name is too long');
      if (genericName.length < 2) errors.push('Generic name is needed for a new medicine');
      if (form.length < 2) errors.push('Form (Tablet, Syrup…) is needed for a new medicine');
      if (form.length > 40 || genericName.length > 160) errors.push('Generic name or form is too long');
    }
    const medicineKey = medication ? `id:${medication.id}` : `new:${brandName}|${strength ?? ''}`.toLowerCase();
    let medicineCode = medication?.medicineCode ?? '';
    if (!medication && !errors.length) {
      medicineCode = newCodes.get(medicineKey) ?? (code && !usedCodes.has(code.toLowerCase()) ? (usedCodes.add(code.toLowerCase()), code) : nextCode());
      newCodes.set(medicineKey, medicineCode);
    }
    // No expiry in the sheet = a non-expiring item (mask, swab, test kit). A value that cannot be read is still an error.
    let expiryDate = parseExpiry(raw.expiryDate);
    if (!text(raw.expiryDate)) { expiryDate = NO_EXPIRY; notes.push('no expiry in sheet (kept as non-expiring)'); }
    else if (!expiryDate) errors.push(`Expiry date "${text(raw.expiryDate)}" not understood (use DD/MM/YYYY)`);
    else if (expiryDate < today) errors.push('Already expired');
    // No batch in the sheet: one is made from the product code (or name) and expiry month, e.g. NB-41190-2028-07.
    let batchNumber = text(raw.batchNumber).replace(/^\*+$/, '');
    if (!batchNumber) {
      const base = (code || brandName.replace(/[^A-Za-z0-9]/g, '').slice(0, 12) || 'ITEM').toUpperCase();
      batchNumber = `NB-${base}-${expiryDate && expiryDate !== NO_EXPIRY ? expiryDate.slice(0, 7) : 'NOEXP'}`;
      notes.push(`no batch in sheet (saved as ${batchNumber})`);
    } else if (batchNumber.length > 80) errors.push('Batch number is too long');
    const quantity = money(raw.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000000) errors.push('Quantity must be a whole number above 0');
    const purchasePrice = money(raw.purchasePrice);
    if (!Number.isFinite(purchasePrice) || purchasePrice < 0) errors.push('Purchase price is missing or wrong');
    const mrp = money(raw.sellingPrice);
    const sellingPrice = Number.isFinite(mrp) ? mrp : NaN;
    if (!Number.isFinite(sellingPrice) || sellingPrice < 0) errors.push('MRP / selling price is missing or wrong');
    // Often a pack vs unit price in old data: imported, but flagged so the price can be checked.
    else if (Number.isFinite(purchasePrice) && sellingPrice < purchasePrice) notes.push('check price: MRP is lower than the purchase price');
    const reorderRaw = text(raw.reorderLevel);
    const reorderLevel = reorderRaw ? money(reorderRaw) : 0;
    if (!Number.isInteger(reorderLevel) || reorderLevel < 0) errors.push('Reorder level must be a whole number');
    const storageLocation = text(raw.storageLocation).slice(0, 120) || null;
    const hsnCode = text(raw.hsnCode).replace(/\s/g, '').slice(0, 20) || null;
    if (hsnCode && !/^\d{4,8}$/.test(hsnCode)) errors.push('HSN code must be 4 to 8 digits');
    const gstText = text(raw.gstRate).replace('%', '');
    const gstRate = gstText ? Number(gstText) : null;
    if (gstRate !== null && ![0, 5, 12, 18, 28].includes(gstRate)) errors.push('GST % must be 0, 5, 12, 18 or 28');
    if (batchNumber && expiryDate) {
      // The same batch label used again for another lot (other expiry or price, e.g. "L/XL"): kept as its own batch, "L/XL-2".
      if (seenBatch.has(`${medicineKey}|${batchNumber.toLowerCase()}`)) {
        let n = 2;
        while (seenBatch.has(`${medicineKey}|${batchNumber.toLowerCase()}-${n}`)) n += 1;
        notes.push(`batch ${batchNumber} is listed again in the sheet (saved as ${batchNumber}-${n})`);
        batchNumber = `${batchNumber}-${n}`.slice(0, 80);
      }
      const key = `${medicineKey}|${batchNumber.toLowerCase()}`;
      seenBatch.add(key);
      const existing = medication ? batchExpiry.get(`${medication.id}|${batchNumber.toLowerCase()}`) : undefined;
      if (existing && existing !== expiryDate) errors.push(`Batch already in stock with expiry ${existing}`);
    }
    return {
      row: raw.row, status: errors.length ? 'error' : 'ok', message: errors.length ? errors.join('; ') : [medication ? 'Adds to existing medicine' : 'New medicine will be added', ...notes].join(' · '),
      medicationId: medication?.id ?? null, isNewMedicine: !medication, medicineKey, medicineName: [medication?.brandName ?? brandName, medication?.strength ?? strength].filter(Boolean).join(' ') || '—',
      medicineCode, brandName: medication?.brandName ?? brandName, genericName, form, strength: medication?.strength ?? strength, unit: medication?.unit ?? (text(raw.unit).slice(0, 20) || null),
      batchNumber, expiryDate: expiryDate ?? '', quantity: Number.isFinite(quantity) ? quantity : 0, purchasePrice: Number.isFinite(purchasePrice) ? purchasePrice : 0, sellingPrice: Number.isFinite(sellingPrice) ? sellingPrice : 0,
      reorderLevel: Number.isInteger(reorderLevel) ? reorderLevel : 0, storageLocation, hsnCode, gstRate: gstRate !== null && Number.isFinite(gstRate) ? gstRate : null,
    } satisfies CheckedImportRow;
  });
}
