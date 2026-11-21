import { z } from 'zod';

const money = z.number().finite().nonnegative().max(999999999999.99).refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-7, 'Use at most two decimal places');
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const id = z.number().int().positive();
const qty = z.number().int().positive().max(10_000_000);
const code = z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9._-]+$/, 'Use letters, digits, dot, dash or underscore');
const reason = z.string().trim().min(3).max(500);
const optionalId = z.coerce.number().int().positive().optional();
const optionalDate = z.iso.date().optional();
const noDuplicates = <T>(key: (v: T) => number) => (lines: T[]) => new Set(lines.map(key)).size === lines.length;

export const idParamSchema = z.object({ id: z.coerce.number().int().positive() });

export const locationSchema = z.object({ code, name: z.string().trim().min(1).max(120), storeType: z.enum(['main', 'sub']), departmentId: id.nullable().optional() }).strict()
  .refine((v) => v.storeType === 'main' || v.departmentId != null, { path: ['departmentId'], message: 'Department sub-stores must be linked to a department' });
export const updateLocationSchema = z.object({ name: z.string().trim().min(1).max(120).optional(), storeType: z.enum(['main', 'sub']).optional(), departmentId: id.nullable().optional(), isActive: z.boolean().optional() }).strict()
  .refine((v) => Object.keys(v).length > 0, 'Supply at least one field');

export const categorySchema = z.object({ code, name: z.string().trim().min(1).max(120) }).strict();
export const updateCategorySchema = z.object({ name: z.string().trim().min(1).max(120).optional(), isActive: z.boolean().optional() }).strict().refine((v) => Object.keys(v).length > 0, 'Supply at least one field');

export const itemSchema = z.object({ code, name: z.string().trim().min(1).max(160), categoryId: id, unit: z.string().trim().min(1).max(30), make: optionalText(120), reorderLevel: z.number().int().min(0).max(10_000_000).default(0) }).strict();
export const updateItemSchema = z.object({ name: z.string().trim().min(1).max(160).optional(), categoryId: id.optional(), unit: z.string().trim().min(1).max(30).optional(), make: optionalText(120), reorderLevel: z.number().int().min(0).max(10_000_000).optional(), isActive: z.boolean().optional() }).strict()
  .refine((v) => Object.keys(v).length > 0, 'Supply at least one field');
export const itemQuerySchema = z.object({ search: z.string().trim().max(80).optional(), categoryId: optionalId, active: z.enum(['true', 'false']).optional() });

export const stockQuerySchema = z.object({ storeId: optionalId, itemId: optionalId, search: z.string().trim().max(80).optional(), includeEmpty: z.enum(['true', 'false']).optional() });

const listQuery = { search: z.string().trim().max(80).optional(), from: optionalDate, to: optionalDate, storeId: optionalId };
export const grnQuerySchema = z.object({ ...listQuery, status: z.enum(['received', 'cancelled']).optional() });
export const grnSchema = z.object({
  storeId: id, supplierId: id, receivedOn: z.iso.date(), supplierInvoiceNo: optionalText(80), notes: optionalText(500),
  lines: z.array(z.object({ itemId: id, quantity: qty, unitCost: money, batchNo: optionalText(80), expiryDate: z.iso.date().nullable().optional() }).strict()).min(1).max(200),
}).strict().refine((v) => v.lines.every((l) => !l.expiryDate || l.expiryDate > v.receivedOn), { path: ['lines'], message: 'Expiry date must be after the received date' });
export const cancelSchema = z.object({ reason }).strict();
export const purchaseReturnSchema = z.object({ returnedOn: z.iso.date(), reason, lines: z.array(z.object({ grnLineId: id, quantity: qty }).strict()).min(1).max(200).refine(noDuplicates((l: { grnLineId: number }) => l.grnLineId), 'Each GRN line may appear once') }).strict();

export const requestQuerySchema = z.object({ ...listQuery, status: z.enum(['pending', 'partially_issued', 'issued', 'cancelled', 'open']).optional(), departmentId: optionalId });
export const requestSchema = z.object({
  fromStoreId: id, departmentId: id.nullable().optional(), toStoreId: id.nullable().optional(), requestedOn: z.iso.date(), notes: optionalText(500),
  lines: z.array(z.object({ itemId: id, quantity: qty }).strict()).min(1).max(200).refine(noDuplicates((l: { itemId: number }) => l.itemId), 'Each item may appear once'),
}).strict().refine((v) => (v.departmentId != null) !== (v.toStoreId != null), { path: ['departmentId'], message: 'Choose either a requesting department or a requesting sub-store' });
export const issueRequestSchema = z.object({ issuedOn: z.iso.date(), notes: optionalText(500), lines: z.array(z.object({ requestLineId: id, quantity: qty }).strict()).min(1).max(200).refine(noDuplicates((l: { requestLineId: number }) => l.requestLineId), 'Each request line may appear once') }).strict();

export const issueQuerySchema = z.object({ ...listQuery, type: z.enum(['department', 'transfer']).optional(), status: z.enum(['issued', 'in_transit', 'received', 'cancelled']).optional(), departmentId: optionalId });
export const issueSchema = z.object({
  fromStoreId: id, departmentId: id.nullable().optional(), toStoreId: id.nullable().optional(), issuedOn: z.iso.date(), notes: optionalText(500),
  lines: z.array(z.object({ itemId: id, quantity: qty }).strict()).min(1).max(200).refine(noDuplicates((l: { itemId: number }) => l.itemId), 'Each item may appear once'),
}).strict().refine((v) => (v.departmentId != null) !== (v.toStoreId != null), { path: ['departmentId'], message: 'Choose either a department (issue) or a destination store (transfer)' })
  .refine((v) => v.toStoreId == null || v.toStoreId !== v.fromStoreId, { path: ['toStoreId'], message: 'Destination store must differ from the issuing store' });
export const receiveSchema = z.object({ receivedOn: z.iso.date() }).strict();
export const issueReturnSchema = z.object({ returnedOn: z.iso.date(), reason, lines: z.array(z.object({ issueLineId: id, quantity: qty }).strict()).min(1).max(200).refine(noDuplicates((l: { issueLineId: number }) => l.issueLineId), 'Each issue line may appear once') }).strict();

export const adjustmentQuerySchema = z.object({ ...listQuery });
export const adjustmentSchema = z.object({ batchId: id, newQuantity: z.number().int().min(0).max(10_000_000), adjustedOn: z.iso.date(), reason }).strict();

export const ledgerQuerySchema = z.object({ itemId: z.coerce.number().int().positive(), storeId: optionalId, from: optionalDate, to: optionalDate });
export const reportStockQuerySchema = z.object({ storeId: optionalId, categoryId: optionalId, search: z.string().trim().max(80).optional() });
export const reorderQuerySchema = z.object({ storeId: optionalId });
export const consumptionQuerySchema = z.object({ from: z.iso.date(), to: z.iso.date(), departmentId: optionalId, storeId: optionalId }).refine((v) => v.from <= v.to, { path: ['to'], message: 'To date must not precede from date' });
export const nearExpiryQuerySchema = z.object({ days: z.coerce.number().int().min(0).max(3650).default(90), storeId: optionalId });

export type LocationInput = z.infer<typeof locationSchema>;
export type LocationUpdate = z.infer<typeof updateLocationSchema>;
export type CategoryInput = z.infer<typeof categorySchema>;
export type CategoryUpdate = z.infer<typeof updateCategorySchema>;
export type ItemInput = z.infer<typeof itemSchema>;
export type ItemUpdate = z.infer<typeof updateItemSchema>;
export type ItemQuery = z.infer<typeof itemQuerySchema>;
export type StockQuery = z.infer<typeof stockQuerySchema>;
export type GrnQuery = z.infer<typeof grnQuerySchema>;
export type GrnInput = z.infer<typeof grnSchema>;
export type PurchaseReturnInput = z.infer<typeof purchaseReturnSchema>;
export type RequestQuery = z.infer<typeof requestQuerySchema>;
export type RequestInput = z.infer<typeof requestSchema>;
export type IssueRequestInput = z.infer<typeof issueRequestSchema>;
export type IssueQuery = z.infer<typeof issueQuerySchema>;
export type IssueInput = z.infer<typeof issueSchema>;
export type IssueReturnInput = z.infer<typeof issueReturnSchema>;
export type AdjustmentQuery = z.infer<typeof adjustmentQuerySchema>;
export type AdjustmentInput = z.infer<typeof adjustmentSchema>;
export type LedgerQuery = z.infer<typeof ledgerQuerySchema>;
export type ReportStockQuery = z.infer<typeof reportStockQuerySchema>;
export type ConsumptionQuery = z.infer<typeof consumptionQuerySchema>;
export type NearExpiryQuery = z.infer<typeof nearExpiryQuerySchema>;
