import { z } from 'zod';

const positiveInt = z.number().int().positive();
export const inventoryListSchema = z.object({ medicationId: z.coerce.number().int().positive().optional(), lowStock: z.enum(['true', 'false']).transform((v) => v === 'true').optional() });
export const inventoryWorklistSchema = z.object({ page: z.coerce.number().int().min(1).max(100000).default(1), pageSize: z.coerce.number().int().min(10).max(100).default(25), search: z.string().trim().max(80).optional(), alert: z.enum(['low-stock', 'expired-stock', 'expiring-stock', 'quarantined-stock']).optional(), available: z.enum(['true', 'false']).optional() });
export type InventoryWorklistInput = z.infer<typeof inventoryWorklistSchema>;
export const inventoryPatientLookupSchema = z.object({ search: z.string().trim().min(2).max(80) });
export const inventoryMedicationLookupSchema = z.object({ search: z.string().trim().min(2).max(80) });
export const adjustStockSchema = z.object({ expectedQuantity: z.number().int().min(0).max(1000000), countedQuantity: z.number().int().min(0).max(1000000), reason: z.string().trim().min(5).max(500) });
export const batchHoldSchema = z.object({ reason: z.string().trim().min(5).max(500) });
export const disposeStockSchema = z.object({ expectedQuantity: z.number().int().min(1).max(1000000), quantity: positiveInt.max(1000000), reason: z.string().trim().min(5).max(500) });
export type DisposeStockInput = z.infer<typeof disposeStockSchema>;
export const stockMovementListSchema = z.object({ page: z.coerce.number().int().min(1).max(100000).default(1), pageSize: z.coerce.number().int().min(10).max(100).default(25) });
export const receiveStockSchema = z.object({ medicationId: positiveInt, batchNumber: z.string().trim().min(1).max(80), expiryDate: z.string().date(), purchasePrice: z.number().min(0).max(100000000), sellingPrice: z.number().min(0).max(100000000), quantity: positiveInt.max(1000000), reorderLevel: z.number().int().min(0).max(1000000).default(0), storageLocation: z.string().trim().max(120).nullable().optional(), reference: z.string().trim().max(160).nullable().optional(), notes: z.string().trim().max(2000).nullable().optional() });
export const dispenseStockSchema = z.object({ batchId: positiveInt, quantity: positiveInt.max(1000000), patientId: positiveInt.nullable().optional(), prescriptionId: positiveInt.nullable().optional(), reference: z.string().trim().max(160).nullable().optional(), notes: z.string().trim().max(2000).nullable().optional(), fefoOverrideReason: z.string().trim().min(5).max(500).nullable().optional(),
  // Emergency / counter issue to an admitted patient: charged to the running inpatient bill at the batch's selling price.
  chargeToAdmission: z.boolean().optional() })
  .refine((value) => !value.prescriptionId || !!value.patientId, { path: ['patientId'], message: 'Patient is required for prescription fulfillment' })
  .refine((value) => !value.chargeToAdmission || !!value.patientId, { path: ['patientId'], message: 'Choose the admitted patient to charge' });
export const dispensePrescriptionsSchema = z.object({
  patientId: positiveInt,
  // withoutStock: the shelf has it but the system shows no stock; billed at the typed unitPrice, stock not touched.
  items: z.array(z.object({ prescriptionId: positiveInt, quantity: positiveInt.max(100000), withoutStock: z.boolean().optional(), unitPrice: z.number().positive().max(1000000).optional() })
    .refine((i) => !i.withoutStock || i.unitPrice !== undefined, { message: 'Enter the rate for a medicine sold without system stock', path: ['unitPrice'] })).min(1).max(60),
  // Optional pharmacy bill made in the same step. 'credit' = bill now, collect later.
  bill: z.object({ method: z.enum(['cash', 'card', 'upi', 'bank_transfer', 'credit', 'inpatient']), amountReceived: z.number().min(0).max(100000000).default(0), reference: z.string().trim().max(120).nullable().optional() }).optional(),
}).refine((value) => new Set(value.items.map((i) => i.prescriptionId)).size === value.items.length, { path: ['items'], message: 'A medicine is selected twice' });
export type DispensePrescriptionsInput = z.infer<typeof dispensePrescriptionsSchema>;
export const directPharmacyBillSchema = z.object({
  patientId: positiveInt,
  items: z.array(z.union([
    z.object({ batchId: positiveInt, quantity: positiveInt.max(100000), expectedUnitPrice: z.number().min(0).max(100000000).optional() }),
    z.object({ medicationId: positiveInt, quantity: positiveInt.max(100000), unitPrice: z.number().positive().max(1000000) }),
  ])).min(1).max(60),
  method: z.enum(['cash', 'card', 'upi', 'bank_transfer', 'credit']),
  amountReceived: z.number().min(0).max(100000000),
  reference: z.string().trim().max(120).nullable().optional(),
}).refine((value) => new Set(value.items.map((item) => 'batchId' in item ? `batch:${item.batchId}` : `medicine:${item.medicationId}`)).size === value.items.length, { path: ['items'], message: 'An item is selected twice' })
  .refine((value) => value.method !== 'credit' || value.amountReceived === 0, { path: ['amountReceived'], message: 'Credit bills cannot include a payment' });
export type DirectPharmacyBillInput = z.infer<typeof directPharmacyBillSchema>;
export const medicationTaxSchema = z.object({ hsnCode: z.string().trim().regex(/^\d{4,8}$/, 'HSN code is 4 to 8 digits').nullable(), gstRate: z.number().refine((v) => [0, 5, 12, 18, 28].includes(v), 'GST must be 0, 5, 12, 18 or 28').nullable().optional() });
/** HSN and/or GST % for many medicines at once; a field left out is not changed. */
export const bulkMedicationTaxSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1, 'Select at least one medicine').max(1000),
  hsnCode: z.string().trim().regex(/^\d{4,8}$/, 'HSN code is 4 to 8 digits').nullable().optional(),
  gstRate: z.number().refine((v) => [0, 5, 12, 18, 28].includes(v), 'GST must be 0, 5, 12, 18 or 28').nullable().optional(),
}).refine((v) => v.hsnCode !== undefined || v.gstRate !== undefined, { message: 'Choose an HSN code or a GST % to apply', path: ['gstRate'] });
export const medicationTaxListSchema =z.object({ search: z.string().trim().max(80).optional() });
export const batchIdParamSchema = z.object({ id: z.coerce.number().int().positive() });
export type ReceiveStockInput = z.infer<typeof receiveStockSchema>;
export type DispenseStockInput = z.infer<typeof dispenseStockSchema>;
export type AdjustStockInput = z.infer<typeof adjustStockSchema>;
export type StockMovementListInput = z.infer<typeof stockMovementListSchema>;

// Excel / CSV stock import. Rows arrive as loose text so each bad cell is reported against its row instead of failing the whole upload.
const importCell = z.union([z.string(), z.number()]).nullable().optional();
export const importStockRowSchema = z.object({
  row: z.number().int().min(1).max(100000),
  medicineCode: importCell, brandName: importCell, genericName: importCell, form: importCell, strength: importCell, unit: importCell,
  batchNumber: importCell, expiryDate: importCell, quantity: importCell, purchasePrice: importCell, sellingPrice: importCell,
  reorderLevel: importCell, storageLocation: importCell, hsnCode: importCell, gstRate: importCell,
});
export const importStockSchema = z.object({
  commit: z.boolean().default(false),
  // Import the good rows and leave out the rows with problems (instead of saving nothing).
  skipErrors: z.boolean().default(false),
  // 'add': new purchases (topped up). 'replace': today's full stock from the pharmacy software (set, and batches not in the sheet go to 0).
  mode: z.enum(['add', 'replace']).default('add'),
  reference: z.string().trim().max(160).nullable().optional(),
  rows: z.array(importStockRowSchema).min(1).max(2000),
});
export type ImportStockRow = z.infer<typeof importStockRowSchema>;
export type ImportStockInput = z.infer<typeof importStockSchema>;
