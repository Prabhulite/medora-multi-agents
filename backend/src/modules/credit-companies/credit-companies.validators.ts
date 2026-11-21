import { z } from 'zod';

const twoDecimals = (v: number) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-7;
const money = z.number().finite().nonnegative().max(999999999999.99).refine(twoDecimals, 'Use at most two decimal places');
const positiveMoney = money.refine((v) => v > 0, 'Amount must be greater than zero');
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const id = z.coerce.number().int().positive();
const percent = z.number().finite().min(0).max(100).refine(twoDecimals, 'Use at most two decimal places');

export const idParamSchema = z.object({ id });

const companyFields = {
  name: z.string().trim().min(1).max(160),
  companyType: z.enum(['corporate', 'insurer', 'government']),
  contactPerson: optionalText(120), phone: optionalText(40), email: z.email().max(160).nullable().optional().or(z.literal('').transform(() => null)),
  address: optionalText(500), creditLimit: money.nullable().optional(), creditDays: z.number().int().min(0).max(365),
  notes: optionalText(500),
};
export const companySchema = z.object({
  code: z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9_.-]+$/, 'Code may contain letters, digits, dot, dash and underscore'),
  ...companyFields, companyType: companyFields.companyType.default('corporate'), creditDays: companyFields.creditDays.default(30),
}).strict();
export const updateCompanySchema = z.object({
  name: companyFields.name.optional(), companyType: companyFields.companyType.optional(), contactPerson: companyFields.contactPerson, phone: companyFields.phone,
  email: companyFields.email, address: companyFields.address, creditLimit: companyFields.creditLimit, creditDays: companyFields.creditDays.optional(),
  notes: companyFields.notes, isActive: z.boolean().optional(),
}).strict().refine((v) => Object.keys(v).length > 0, 'Supply at least one field');
export const companyListSchema = z.object({ search: z.string().trim().max(100).optional(), status: z.enum(['active', 'inactive', 'all']).default('all') });

const coverageBase = z.object({
  companyId: id, patientId: id, memberNumber: z.string().trim().min(1).max(80), employeeName: optionalText(160), relationship: optionalText(40),
  validFrom: z.iso.date(), validTo: z.iso.date().nullable().optional(), coveragePercent: percent.refine((v) => v > 0, 'Coverage must be greater than zero').default(100), notes: optionalText(500),
}).strict();
export const coverageSchema = coverageBase.refine((v) => !v.validTo || v.validTo >= v.validFrom, { path: ['validTo'], message: 'Valid-to date cannot precede valid-from date' });
export const updateCoverageSchema = z.object({
  memberNumber: z.string().trim().min(1).max(80).optional(), employeeName: optionalText(160), relationship: optionalText(40), validFrom: z.iso.date().optional(),
  validTo: z.iso.date().nullable().optional(), coveragePercent: percent.refine((v) => v > 0, 'Coverage must be greater than zero').optional(), notes: optionalText(500), isActive: z.boolean().optional(),
}).strict().refine((v) => Object.keys(v).length > 0, 'Supply at least one field');
export const coverageListSchema = z.object({ patientId: id.optional(), companyId: id.optional(), search: z.string().trim().max(100).optional(), activeOn: z.iso.date().optional() });

export const invoiceLookupSchema = z.object({ search: z.string().trim().max(100).optional(), patientId: id.optional() });

export const creditBillSchema = z.object({
  companyId: id, invoiceId: id, amount: positiveMoney.optional(), coverageId: id.nullable().optional(),
  billType: z.enum(['opd', 'inpatient', 'pharmacy', 'other']).default('opd'), billDate: z.iso.date().optional(), notes: optionalText(500),
}).strict();
export const billListSchema = z.object({
  companyId: id.optional(), patientId: id.optional(), invoiceId: id.optional(), search: z.string().trim().max(100).optional(),
  status: z.enum(['outstanding', 'partially_settled', 'settled', 'cancelled', 'open']).optional(), from: z.iso.date().optional(), to: z.iso.date().optional(),
});
export const reasonSchema = z.object({ reason: z.string().trim().min(3).max(500) }).strict();

export const settlementSchema = z.object({
  companyId: id, receivedOn: z.iso.date(), method: z.enum(['cheque', 'bank_transfer', 'cash', 'card', 'other']), amount: positiveMoney,
  referenceNumber: optionalText(120), bankName: optionalText(120), chequeDate: z.iso.date().nullable().optional(), notes: optionalText(500),
  allocations: z.array(z.object({ creditBillId: id, amount: positiveMoney }).strict()).min(1).max(200),
}).strict()
  .refine((v) => v.method !== 'cheque' && v.method !== 'bank_transfer' || Boolean(v.referenceNumber), { path: ['referenceNumber'], message: 'Reference / cheque number is required for cheque and bank transfer' })
  .refine((v) => new Set(v.allocations.map((a) => a.creditBillId)).size === v.allocations.length, { path: ['allocations'], message: 'Each credit bill may appear only once' })
  .refine((v) => Math.round(v.allocations.reduce((s, a) => s + Math.round(a.amount * 100), 0)) === Math.round(v.amount * 100), { path: ['allocations'], message: 'Allocations must add up to the receipt amount' });
export const settlementListSchema = z.object({
  companyId: id.optional(), status: z.enum(['active', 'cancelled']).optional(), method: z.enum(['cheque', 'bank_transfer', 'cash', 'card', 'other']).optional(),
  search: z.string().trim().max(100).optional(), from: z.iso.date().optional(), to: z.iso.date().optional(),
});

export const adjustmentSchema = z.object({ creditBillId: id, adjustmentType: z.enum(['credit_note', 'write_off']), amount: positiveMoney, reason: z.string().trim().min(3).max(500) }).strict();
export const adjustmentDecisionSchema = z.object({ decision: z.enum(['approve', 'reject']), note: optionalText(500) }).strict()
  .refine((v) => v.decision === 'approve' || Boolean(v.note), { path: ['note'], message: 'A note is required when rejecting' });
export const adjustmentListSchema = z.object({ companyId: id.optional(), creditBillId: id.optional(), status: z.enum(['pending', 'approved', 'rejected']).optional() });

export const reportQuerySchema = z.object({ companyId: id.optional(), asOf: z.iso.date().optional() });
export const statementQuerySchema = z.object({ companyId: id, from: z.iso.date(), to: z.iso.date() }).refine((v) => v.from <= v.to, { path: ['to'], message: 'To date cannot precede from date' });
export const historyQuerySchema = z.object({ companyId: id.optional(), from: z.iso.date().optional(), to: z.iso.date().optional(), includeCancelled: z.enum(['true', 'false']).default('false') });

export type CompanyInput = z.infer<typeof companySchema>;
export type CompanyUpdate = z.infer<typeof updateCompanySchema>;
export type CompanyListQuery = z.infer<typeof companyListSchema>;
export type CoverageInput = z.infer<typeof coverageSchema>;
export type CoverageUpdate = z.infer<typeof updateCoverageSchema>;
export type CoverageListQuery = z.infer<typeof coverageListSchema>;
export type InvoiceLookupQuery = z.infer<typeof invoiceLookupSchema>;
export type CreditBillInput = z.infer<typeof creditBillSchema>;
export type BillListQuery = z.infer<typeof billListSchema>;
export type SettlementInput = z.infer<typeof settlementSchema>;
export type SettlementListQuery = z.infer<typeof settlementListSchema>;
export type AdjustmentInput = z.infer<typeof adjustmentSchema>;
export type AdjustmentDecision = z.infer<typeof adjustmentDecisionSchema>;
export type AdjustmentListQuery = z.infer<typeof adjustmentListSchema>;
export type ReportQuery = z.infer<typeof reportQuerySchema>;
export type StatementQuery = z.infer<typeof statementQuerySchema>;
export type HistoryQuery = z.infer<typeof historyQuerySchema>;
