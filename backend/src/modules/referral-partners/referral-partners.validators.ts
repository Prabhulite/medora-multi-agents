import { z } from 'zod';

const twoDecimals = (v: number) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-7;
const money = z.number().finite().nonnegative().max(999999999999.99).refine(twoDecimals, 'Use at most two decimal places');
const positiveMoney = z.number().finite().positive().max(999999999999.99).refine(twoDecimals, 'Use at most two decimal places');
const percent = z.number().finite().min(0).max(100).refine(twoDecimals, 'Use at most two decimal places');
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const requiredText = (max: number) => z.string().trim().min(1).max(max);
const id = z.coerce.number().int().positive();
const optionalId = z.coerce.number().int().positive().optional();
const optionalDate = z.iso.date().optional();

export const PARTNER_TYPES = ['collecting_centre', 'agency', 'online_agent'] as const;
export const PAYMENT_METHODS = ['cash', 'card', 'cheque', 'bank_transfer', 'online'] as const;

export const idParamSchema = z.object({ id });

export const partnerSchema = z.object({
  partnerType: z.enum(PARTNER_TYPES),
  code: z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/, 'Code may contain letters, digits, - and _ only'),
  name: requiredText(160),
  contactPerson: optionalText(120), phone: optionalText(30), email: z.email().max(120).nullable().optional(), address: optionalText(300),
  creditLimit: money.default(0),
  commissionPercent: percent.default(0),
  notes: optionalText(500),
}).strict();
export const updatePartnerSchema = z.object({
  name: requiredText(160).optional(),
  contactPerson: optionalText(120), phone: optionalText(30), email: z.email().max(120).nullable().optional(), address: optionalText(300),
  commissionPercent: percent.optional(), isActive: z.boolean().optional(), notes: optionalText(500),
}).strict().refine((v) => Object.keys(v).length > 0, 'Supply at least one field');
export const creditLimitSchema = z.object({ creditLimit: money, reason: optionalText(500) }).strict();
export const partnerListQuery = z.object({
  search: z.string().trim().max(100).optional(),
  type: z.enum(PARTNER_TYPES).optional(),
  active: z.enum(['true', 'false']).optional(),
});

export const referenceBookSchema = z.object({
  partnerId: z.number().int().positive(),
  bookNumber: requiredText(40),
  startNumber: z.number().int().min(1).max(9999999),
  endNumber: z.number().int().min(1).max(9999999),
  issuedOn: optionalDate,
  notes: optionalText(500),
}).strict()
  .refine((v) => v.endNumber >= v.startNumber, { path: ['endNumber'], message: 'Ending number must not be below the starting number' })
  .refine((v) => v.endNumber - v.startNumber < 1000, { path: ['endNumber'], message: 'A book may contain at most 1000 leaves' });
export const bookStatusSchema = z.object({ status: z.enum(['active', 'closed', 'cancelled']) }).strict();
export const bookListQuery = z.object({ partnerId: optionalId, status: z.enum(['active', 'closed', 'cancelled']).optional() });

const billLineSchema = z.object({
  lineType: z.enum(['service', 'lab_test', 'manual']),
  serviceId: z.number().int().positive().optional(),
  labTestId: z.number().int().positive().optional(),
  description: z.string().trim().min(1).max(180).optional(),
  unitPrice: money.optional(),
  quantity: z.number().int().min(1).max(1000).default(1),
}).strict().superRefine((line, ctx) => {
  if (line.lineType === 'service' && !line.serviceId) ctx.addIssue({ code: 'custom', path: ['serviceId'], message: 'serviceId is required for service lines' });
  if (line.lineType === 'lab_test' && !line.labTestId) ctx.addIssue({ code: 'custom', path: ['labTestId'], message: 'labTestId is required for laboratory test lines' });
  if (line.lineType === 'manual' && (!line.description || line.unitPrice === undefined)) ctx.addIssue({ code: 'custom', path: ['description'], message: 'Manual lines need a description and unit price' });
  if (line.lineType !== 'manual' && line.unitPrice !== undefined) ctx.addIssue({ code: 'custom', path: ['unitPrice'], message: 'Price comes from the master for service and test lines' });
});
export const billSchema = z.object({
  partnerId: z.number().int().positive(),
  patientId: z.number().int().positive().nullable().optional(),
  patientName: optionalText(160),
  patientPhone: optionalText(30),
  referringDoctor: optionalText(160),
  referenceBookId: z.number().int().positive().nullable().optional(),
  referenceNumber: z.number().int().positive().nullable().optional(),
  notes: optionalText(500),
  lines: z.array(billLineSchema).min(1).max(50),
}).strict()
  .refine((v) => !!v.patientId || !!v.patientName, { path: ['patientName'], message: 'Select a patient or enter the referred patient name' })
  .refine((v) => (v.referenceBookId == null) === (v.referenceNumber == null), { path: ['referenceNumber'], message: 'Reference book and reference number go together' });
export const billListQuery = z.object({
  partnerId: optionalId,
  status: z.enum(['active', 'cancelled', 'refunded']).optional(),
  search: z.string().trim().max(100).optional(),
  from: optionalDate, to: optionalDate,
});
export const cancelSchema = z.object({ reason: requiredText(500) }).strict();
export const refundSchema = z.object({ lineIds: z.array(z.number().int().positive()).min(1).max(50), reason: requiredText(500) }).strict();

export const depositSchema = z.object({
  partnerId: z.number().int().positive(), amount: positiveMoney, paymentMethod: z.enum(PAYMENT_METHODS),
  reference: optionalText(80), reason: optionalText(500),
}).strict();
export const noteSchema = z.object({ partnerId: z.number().int().positive(), amount: positiveMoney, reason: requiredText(500), reference: optionalText(80) }).strict();
export const paymentToPartnerSchema = z.object({
  partnerId: z.number().int().positive(), amount: positiveMoney, paymentMethod: z.enum(PAYMENT_METHODS),
  reference: optionalText(80), reason: requiredText(500),
}).strict();
export const receiptListQuery = z.object({
  partnerId: optionalId,
  kind: z.enum(['deposit', 'credit_note', 'debit_note', 'payment_to_partner']).optional(),
  status: z.enum(['active', 'cancelled']).optional(),
  from: optionalDate, to: optionalDate,
});

export const payoutSchema = z.object({
  partnerId: z.number().int().positive(), periodTo: optionalDate,
  settlementMode: z.enum(['cash', 'bank_transfer', 'cheque', 'adjust_balance']),
  reference: optionalText(80), notes: optionalText(500),
}).strict();
export const payoutListQuery = z.object({ partnerId: optionalId });

export const statementQuery = z.object({ partnerId: id, from: optionalDate, to: optionalDate })
  .refine((v) => !v.from || !v.to || v.from <= v.to, { path: ['to'], message: 'To date must not precede from date' });
export const reportRangeQuery = z.object({ from: optionalDate, to: optionalDate, type: z.enum(PARTNER_TYPES).optional() });
export const outstandingQuery = z.object({ type: z.enum(PARTNER_TYPES).optional(), onlyOutstanding: z.enum(['true', 'false']).optional() });
export const commissionDueQuery = z.object({ partnerId: optionalId, periodTo: optionalDate });
export const catalogQuery = z.object({ search: z.string().trim().max(100).optional() });

export type PartnerInput = z.infer<typeof partnerSchema>;
export type PartnerUpdate = z.infer<typeof updatePartnerSchema>;
export type ReferenceBookInput = z.infer<typeof referenceBookSchema>;
export type BillInput = z.infer<typeof billSchema>;
export type BillListQuery = z.infer<typeof billListQuery>;
export type RefundInput = z.infer<typeof refundSchema>;
export type DepositInput = z.infer<typeof depositSchema>;
export type NoteInput = z.infer<typeof noteSchema>;
export type PaymentToPartnerInput = z.infer<typeof paymentToPartnerSchema>;
export type ReceiptListQuery = z.infer<typeof receiptListQuery>;
export type PayoutInput = z.infer<typeof payoutSchema>;
