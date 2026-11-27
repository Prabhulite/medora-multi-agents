import { BILL_HEAD_KEYS } from './bill-heads.js';
import { z } from 'zod';

const twoDecimals = (v: number) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-7;
const money = z.number().finite().nonnegative().max(99999999.99).refine(twoDecimals, 'Use at most two decimal places');
const positiveMoney = money.refine((v) => v > 0, 'Amount must be greater than zero');
const quantity = z.number().finite().positive().max(99999.99).refine(twoDecimals, 'Use at most two decimal places');
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const reason = z.string().trim().min(3).max(500);
const id = z.coerce.number().int().positive();

export const idParamSchema = z.object({ id });
export const admissionParamSchema = z.object({ admissionId: id });
export const admissionChildParamSchema = z.object({ admissionId: id, childId: id });

export const admissionListSchema = z.object({
  search: z.string().trim().max(80).optional(),
  status: z.enum(['admitted', 'transferred', 'discharged', 'active', 'all']).default('active'),
  billing: z.enum(['open', 'finalized']).optional(),
}).strict();

export const lookupSchema = z.object({ search: z.string().trim().max(80).default('') }).strict();

export const tariffListSchema = z.object({ wardId: id.optional(), includeInactive: z.enum(['true', 'false']).optional() }).strict();
export const tariffSchema = z.object({
  wardId: z.number().int().positive(),
  bedId: z.number().int().positive().nullable().optional(),
  dailyRate: positiveMoney,
  nursingRate: money.nullable().optional(),
  housekeepingRate: money.nullable().optional(),
  admissionFee: money.nullable().optional(),
  gstRate: z.number().refine((v) => [0, 5, 12, 18, 28].includes(v), 'GST must be 0, 5, 12, 18 or 28').nullable().optional(),
  effectiveFrom: z.iso.date(),
  notes: optionalText(500),
}).strict();
export const tariffUpdateSchema = z.object({ isActive: z.boolean().optional(), notes: optionalText(500) }).strict()
  .refine((v) => Object.keys(v).length > 0, 'Supply at least one field');

export const chargeSchema = z.object({
  // 'pharmacy' with medicationId: a medicine given to the patient, billed at the typed (or last imported) rate; stock is kept in the hospital's own pharmacy software.
  category: z.enum(['service', 'professional', 'other', 'pharmacy']),
  medicationId: z.number().int().positive().nullable().optional(),
  billHead: z.enum(BILL_HEAD_KEYS).nullable().optional(),
  gstRate: z.number().refine((v) => [0, 5, 12, 18, 28].includes(v), 'GST must be 0, 5, 12, 18 or 28').nullable().optional(),
  chargeMasterId: z.number().int().positive().nullable().optional(),
  doctorId: z.number().int().positive().nullable().optional(),
  description: optionalText(200),
  quantity: quantity.default(1),
  unitPrice: money.nullable().optional(),
  chargeDate: z.iso.date().optional(),
}).strict().superRefine((v, ctx) => {
  if (v.category === 'professional' && !v.doctorId) ctx.addIssue({ code: 'custom', path: ['doctorId'], message: 'Doctor is required for a professional fee' });
  if (v.category === 'pharmacy' && !v.medicationId) ctx.addIssue({ code: 'custom', path: ['medicationId'], message: 'Choose the medicine' });
  if (!v.chargeMasterId && v.unitPrice == null) ctx.addIssue({ code: 'custom', path: ['unitPrice'], message: 'Unit price is required unless a charge master item is selected' });
  if (!v.chargeMasterId && !v.description && v.category !== 'professional' && v.category !== 'pharmacy') ctx.addIssue({ code: 'custom', path: ['description'], message: 'Description is required unless a charge master item is selected' });
});
export const cancelSchema = z.object({ reason }).strict();
/** Edit a bill line in place (heading, wording, quantity, rate, GST, doctor). */
export const updateChargeSchema = z.object({
  billHead: z.enum(BILL_HEAD_KEYS).optional(),
  description: z.string().trim().min(1).max(200).optional(),
  quantity: quantity.optional(),
  unitPrice: money.optional(),
  gstRate: z.number().refine((v) => [0, 5, 12, 18, 28].includes(v), 'GST must be 0, 5, 12, 18 or 28').nullable().optional(),
  doctorId: z.number().int().positive().nullable().optional(),
}).strict().refine((v) => Object.keys(v).length > 0, 'Nothing to change');
export type UpdateChargeInput = z.infer<typeof updateChargeSchema>;

export const advanceSchema = z.object({
  amount: positiveMoney,
  method: z.enum(['cash', 'card', 'upi', 'bank_transfer', 'cheque']),
  reference: optionalText(120),
}).strict();

export const finalizeSchema = z.object({
  discount: money.default(0),
  tax: money.default(0),
  notes: optionalText(500),
  applyAdvances: z.boolean().default(true),
}).strict();

/** ER case id in the path (emergency running bill). */
export const caseParamSchema = z.object({ caseId: id });
export const caseChildParamSchema = z.object({ caseId: id, childId: id });
/** Final bill for a patient who went home from the ER: discount, then payments taken now (one or split). */
export const emergencyFinalizeSchema = z.object({
  discount: money.default(0),
  notes: optionalText(500),
  payments: z.array(z.object({ method: z.enum(['cash', 'card', 'upi', 'bank_transfer', 'cheque']), amount: positiveMoney, reference: optionalText(120) }).strict()).max(6).default([]),
}).strict();
/** One list of everyone with a running bill: in the ER, admitted, or discharged with the final bill still to make. */
export const patientBillsSchema = z.object({
  search: z.string().trim().max(80).optional(),
  show: z.enum(['open', 'all']).default('open'),
}).strict();
export type EmergencyFinalizeInput = z.infer<typeof emergencyFinalizeSchema>;
export type PatientBillsInput = z.infer<typeof patientBillsSchema>;

export const wardRequestListSchema = z.object({
  search: z.string().trim().max(80).optional(),
  status: z.enum(['requested', 'partially_issued', 'issued', 'cancelled', 'pending', 'all']).default('all'),
  admissionId: id.optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
}).strict();
export const wardRequestSchema = z.object({
  admissionId: z.number().int().positive(),
  notes: optionalText(500),
  lines: z.array(z.object({
    medicationId: z.number().int().positive(),
    quantity: z.number().int().positive().max(100000),
    instructions: optionalText(255),
  }).strict()).min(1).max(50),
}).strict().refine((v) => new Set(v.lines.map((l) => l.medicationId)).size === v.lines.length, { path: ['lines'], message: 'Each medication may appear only once per request' });
export const issueSchema = z.object({
  notes: optionalText(500),
  lines: z.array(z.object({ lineId: z.number().int().positive(), quantity: z.number().int().positive().max(100000) }).strict()).min(1).max(50),
}).strict().refine((v) => new Set(v.lines.map((l) => l.lineId)).size === v.lines.length, { path: ['lines'], message: 'Each request line may appear only once' });
export const returnSchema = z.object({
  allocationId: z.number().int().positive(),
  quantity: z.number().int().positive().max(100000),
  reason,
}).strict();

export type TariffInput = z.infer<typeof tariffSchema>;
export type TariffUpdate = z.infer<typeof tariffUpdateSchema>;
export type ChargeInput = z.infer<typeof chargeSchema>;
export type AdvanceInput = z.infer<typeof advanceSchema>;
export type FinalizeInput = z.infer<typeof finalizeSchema>;
export type AdmissionListInput = z.infer<typeof admissionListSchema>;
export type WardRequestListInput = z.infer<typeof wardRequestListSchema>;
export type WardRequestInput = z.infer<typeof wardRequestSchema>;
export type IssueInput = z.infer<typeof issueSchema>;
export type ReturnInput = z.infer<typeof returnSchema>;
