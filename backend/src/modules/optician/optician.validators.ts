import { z } from 'zod';
import { OPTICAL_PRODUCT_TYPES } from '../../database/entities/OpticalProduct.js';
import { OPTICAL_PAYMENT_METHODS } from '../../database/entities/OpticalPayment.js';

const twoDp = (v: number) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-7;
export const money = z.number().finite().nonnegative().max(999999999999.99).refine(twoDp, 'Use at most two decimal places');
const positiveMoney = money.refine((v) => v > 0, 'Amount must be greater than zero');
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const quarterStep = (min: number, max: number) => z.number().finite().min(min).max(max).refine((v) => Math.abs(v * 4 - Math.round(v * 4)) < 1e-7, 'Use 0.25 dioptre steps');
const pd = z.number().finite().min(40).max(85).refine((v) => Math.abs(v * 10 - Math.round(v * 10)) < 1e-7, 'Use at most one decimal place');
const id = z.number().int().positive();
const isoDate = z.iso.date();

const sph = () => quarterStep(-30, 30).nullable().optional();
const cyl = () => quarterStep(-15, 15).nullable().optional();
const axis = () => z.number().int().min(0).max(180).nullable().optional();
const add = () => quarterStep(0, 4).nullable().optional();

const examFields = {
  examinedOn: isoDate, examinerUserId: id.nullable().optional(),
  reSph: sph(), reCyl: cyl(), reAxis: axis(), reAdd: add(), rePrism: optionalText(30), reVa: optionalText(20), reNearVa: optionalText(20),
  leSph: sph(), leCyl: cyl(), leAxis: axis(), leAdd: add(), lePrism: optionalText(30), leVa: optionalText(20), leNearVa: optionalText(20),
  pdDistance: pd.nullable().optional(), pdNear: pd.nullable().optional(),
  recommendedLensType: optionalText(80), validUntil: isoDate.nullable().optional(), notes: optionalText(1000),
};
type AxisCheck = { reCyl?: number | null; reAxis?: number | null; leCyl?: number | null; leAxis?: number | null; examinedOn?: string; validUntil?: string | null };
const axisRule = (v: AxisCheck, ctx: z.RefinementCtx) => {
  for (const p of ['re', 'le'] as const) {
    const cyl = v[`${p}Cyl`]; const axis = v[`${p}Axis`];
    if (cyl != null && cyl !== 0 && axis == null) ctx.addIssue({ code: 'custom', path: [`${p}Axis`], message: 'Axis is required when cylinder is set' });
  }
  if (v.examinedOn && v.validUntil && v.validUntil < v.examinedOn) ctx.addIssue({ code: 'custom', path: ['validUntil'], message: 'Valid-until cannot precede the examination date' });
};
export const examinationSchema = z.object({ patientId: id, ...examFields }).strict().superRefine(axisRule);
export const updateExaminationSchema = z.object({ ...examFields, examinedOn: isoDate.optional() }).strict().superRefine(axisRule);

const productFields = {
  name: z.string().trim().min(1).max(160), productType: z.enum(OPTICAL_PRODUCT_TYPES), brand: optionalText(80), manufacturer: optionalText(120),
  colour: optionalText(40), size: optionalText(40), lensIndex: optionalText(20), attributes: optionalText(255),
  retailPrice: money, reorderLevel: z.number().int().min(0).max(1000000).default(0),
};
export const productSchema = z.object({ code: z.string().trim().min(1).max(40), ...productFields }).strict();
export const updateProductSchema = z.object({
  name: productFields.name.optional(), productType: productFields.productType.optional(), brand: optionalText(80), manufacturer: optionalText(120),
  colour: optionalText(40), size: optionalText(40), lensIndex: optionalText(20), attributes: optionalText(255),
  retailPrice: money.optional(), reorderLevel: z.number().int().min(0).max(1000000).optional(), isActive: z.boolean().optional(),
}).strict().refine((v) => Object.keys(v).length > 0, 'Supply at least one field');

export const receiptSchema = z.object({
  supplierId: id.nullable().optional(), receivedOn: isoDate, invoiceReference: optionalText(80), notes: optionalText(500),
  lines: z.array(z.object({ productId: id, batchNumber: optionalText(60), quantity: z.number().int().min(1).max(100000), unitCost: money, expiryDate: isoDate.nullable().optional() }).strict()).min(1).max(200),
}).strict();

const paymentFields = { amount: positiveMoney, method: z.enum(OPTICAL_PAYMENT_METHODS), reference: optionalText(80) };
export const paymentSchema = z.object(paymentFields).strict();

export const orderSchema = z.object({
  patientId: id, examinationId: id.nullable().optional(), orderDate: isoDate.optional(),
  lensDetails: optionalText(500), labName: optionalText(120), expectedOn: isoDate.nullable().optional(), jobNotes: optionalText(1000),
  lines: z.array(z.object({ productId: id, batchId: id.nullable().optional(), quantity: z.number().int().min(1).max(1000), unitPrice: money.optional(), discount: money.default(0), description: optionalText(255) }).strict()).min(1).max(50),
  advance: z.object(paymentFields).strict().nullable().optional(),
}).strict();
export const orderStatusSchema = z.object({ status: z.enum(['in_lab', 'ready', 'delivered']) }).strict();
export const cancelSchema = z.object({ reason: z.string().trim().min(3).max(500), refundMethod: z.enum(OPTICAL_PAYMENT_METHODS).default('cash') }).strict();

export const repairSchema = z.object({
  patientId: id.nullable().optional(), customerName: z.string().trim().min(1).max(160).optional(), customerPhone: optionalText(40),
  itemDescription: z.string().trim().min(1).max(255), problem: z.string().trim().min(1).max(500), receivedOn: isoDate.optional(), expectedOn: isoDate.nullable().optional(),
  estimate: money.default(0), notes: optionalText(500), advance: z.object(paymentFields).strict().nullable().optional(),
}).strict().refine((v) => v.patientId != null || !!v.customerName, { path: ['customerName'], message: 'Customer name is required when no patient is linked' });
export const updateRepairSchema = z.object({
  customerPhone: optionalText(40), itemDescription: z.string().trim().min(1).max(255).optional(), problem: z.string().trim().min(1).max(500).optional(),
  expectedOn: isoDate.nullable().optional(), estimate: money.optional(), charges: money.nullable().optional(), workDone: optionalText(500), notes: optionalText(500),
}).strict().refine((v) => Object.keys(v).length > 0, 'Supply at least one field');
export const repairStatusSchema = z.object({ status: z.enum(['in_repair', 'ready', 'delivered']) }).strict();

export const idParamSchema = z.object({ id: z.coerce.number().int().positive() });
const optionalQueryDate = isoDate.optional();
export const examListQuerySchema = z.object({ patientId: z.coerce.number().int().positive().optional(), search: z.string().trim().max(80).optional(), from: optionalQueryDate, to: optionalQueryDate });
export const productListQuerySchema = z.object({ search: z.string().trim().max(80).optional(), type: z.enum(OPTICAL_PRODUCT_TYPES).optional(), active: z.enum(['true', 'false', 'all']).optional() });
export const receiptListQuerySchema = z.object({ from: optionalQueryDate, to: optionalQueryDate });
export const orderListQuerySchema = z.object({ search: z.string().trim().max(80).optional(), status: z.enum(['ordered', 'in_lab', 'ready', 'delivered', 'cancelled', 'pending']).optional(), from: optionalQueryDate, to: optionalQueryDate, patientId: z.coerce.number().int().positive().optional() });
export const repairListQuerySchema = z.object({ search: z.string().trim().max(80).optional(), status: z.enum(['received', 'in_repair', 'ready', 'delivered', 'cancelled', 'pending']).optional(), from: optionalQueryDate, to: optionalQueryDate });
export const rangeQuerySchema = z.object({ from: isoDate, to: isoDate }).refine((v) => v.from <= v.to, { path: ['to'], message: '"to" must not precede "from"' });

export type ExaminationInput = z.infer<typeof examinationSchema>;
export type ExaminationUpdate = z.infer<typeof updateExaminationSchema>;
export type ProductInput = z.infer<typeof productSchema>;
export type ProductUpdate = z.infer<typeof updateProductSchema>;
export type ReceiptInput = z.infer<typeof receiptSchema>;
export type PaymentInput = z.infer<typeof paymentSchema>;
export type OrderInput = z.infer<typeof orderSchema>;
export type CancelInput = z.infer<typeof cancelSchema>;
export type RepairInput = z.infer<typeof repairSchema>;
export type RepairUpdate = z.infer<typeof updateRepairSchema>;
export type ExamListQuery = z.infer<typeof examListQuerySchema>;
export type ProductListQuery = z.infer<typeof productListQuerySchema>;
export type ReceiptListQuery = z.infer<typeof receiptListQuerySchema>;
export type OrderListQuery = z.infer<typeof orderListQuerySchema>;
export type RepairListQuery = z.infer<typeof repairListQuerySchema>;
