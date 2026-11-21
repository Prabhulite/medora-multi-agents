import { z } from 'zod';

// Supplier invoice / payment columns are decimal(12,2); keep the same ceiling as the procurement validators.
const money = z.number().finite().positive().max(100000000).refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-7, 'Use at most two decimal places');
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const reasonText = z.string().trim().min(3).max(500);
export const paymentMethods = ['cash', 'cheque', 'bank_transfer'] as const;
export const voucherStatuses = ['draft', 'approved', 'settled', 'rejected', 'cancelled'] as const;

const paymentDetails = {
  paymentMethod: z.enum(paymentMethods),
  chequeNumber: optionalText(40),
  chequeDate: z.iso.date().nullable().optional(),
  bankName: optionalText(120),
  bankReference: optionalText(120),
  payeeName: optionalText(180),
  acPayeeOnly: z.boolean().optional(),
};
type PaymentDetails = { paymentMethod: string; chequeNumber?: string | null; chequeDate?: string | null; bankName?: string | null; bankReference?: string | null };
function checkPaymentDetails(v: PaymentDetails, ctx: z.RefinementCtx) {
  if (v.paymentMethod === 'cheque') {
    if (!v.chequeNumber) ctx.addIssue({ code: 'custom', path: ['chequeNumber'], message: 'Cheque number is required for cheque payments' });
    if (!v.chequeDate) ctx.addIssue({ code: 'custom', path: ['chequeDate'], message: 'Cheque date is required for cheque payments' });
    if (!v.bankName) ctx.addIssue({ code: 'custom', path: ['bankName'], message: 'Bank is required for cheque payments' });
  } else if (v.chequeNumber || v.chequeDate) {
    ctx.addIssue({ code: 'custom', path: ['chequeNumber'], message: 'Cheque details are only allowed for cheque payments' });
  }
}
const lineSchema = z.object({ supplierInvoiceId: z.number().int().positive(), amount: money }).strict();
const lines = z.array(lineSchema).min(1).max(100).refine((items) => new Set(items.map((i) => i.supplierInvoiceId)).size === items.length, 'Each supplier invoice may appear only once per voucher');

export const createVoucherSchema = z.object({
  supplierId: z.number().int().positive(),
  voucherDate: z.iso.date(),
  ...paymentDetails,
  notes: optionalText(500),
  lines,
}).strict().superRefine(checkPaymentDetails);
export const updateVoucherSchema = createVoucherSchema;
export const approveSchema = z.object({ comments: optionalText(500) }).strict();
export const reasonSchema = z.object({ reason: reasonText }).strict();
export const settleSchema = z.object({
  paidOn: z.iso.date(),
  ...paymentDetails,
  comments: optionalText(500),
}).strict().superRefine(checkPaymentDetails);
export const voucherIdSchema = z.object({ id: z.coerce.number().int().positive() }).strict();
export const listVouchersSchema = z.object({
  status: z.enum(voucherStatuses).optional(),
  supplierId: z.coerce.number().int().positive().optional(),
  search: z.string().trim().max(80).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
}).strict();
export const duesSchema = z.object({
  supplierId: z.coerce.number().int().positive().optional(),
  asOf: z.iso.date().optional(),
  includeSettled: z.enum(['true', 'false']).optional(),
}).strict();
export const rangeSchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  supplierId: z.coerce.number().int().positive().optional(),
}).strict().refine((v) => v.from <= v.to, { path: ['to'], message: 'To date must be on or after from date' });
export const optionalRangeSchema = z.object({ from: z.iso.date().optional(), to: z.iso.date().optional() }).strict();

export type CreateVoucherInput = z.infer<typeof createVoucherSchema>;
export type SettleInput = z.infer<typeof settleSchema>;
export type ListVouchersQuery = z.infer<typeof listVouchersSchema>;
export type DuesQuery = z.infer<typeof duesSchema>;
export type RangeQuery = z.infer<typeof rangeSchema>;
