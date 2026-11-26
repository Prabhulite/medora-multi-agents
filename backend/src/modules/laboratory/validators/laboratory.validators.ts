import { z } from 'zod';
const positiveInt = z.number().int().positive();
// A parameter of a multi-parameter test, e.g. { name: 'Haemoglobin', unit: 'g/dL', low: 13, high: 17 }.
const labParameterSchema = z.object({ name: z.string().trim().min(1).max(80), unit: z.string().trim().max(30).nullable().default(null), low: z.number().nullable().default(null), high: z.number().nullable().default(null), range: z.string().trim().max(80).nullable().default(null) })
  .refine((p) => p.low === null || p.high === null || p.low <= p.high, { message: 'Low must not be above high', path: ['high'] });
const labParametersSchema = z.array(labParameterSchema).max(40).refine((list) => new Set(list.map((p) => p.name.toLowerCase())).size === list.length, 'Parameter names must be different').nullable();
export const laboratoryOrderListSchema = z.object({ patientId: z.coerce.number().int().positive().optional(), status: z.enum(['ordered', 'collected', 'processing', 'verified', 'completed', 'cancelled']).optional() });
export const laboratoryWorklistSchema = z.object({ page: z.coerce.number().int().min(1).max(100000).default(1), pageSize: z.coerce.number().int().min(10).max(100).default(25), search: z.string().trim().min(2).max(80).optional(), status: z.enum(['ordered', 'collected', 'processing', 'verified', 'completed', 'cancelled']).optional() });
export const laboratoryCommunicationQueueSchema = z.object({ page: z.coerce.number().int().min(1).max(100000).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25), search: z.string().trim().min(2).max(80).optional() });
export const laboratoryPatientLookupSchema = z.object({ search: z.string().trim().min(2).max(80) });
export const laboratoryDoctorLookupSchema = z.object({ search: z.string().trim().min(2).max(80) });
export const createLaboratoryTestSchema = z.object({ gstRate: z.number().refine((v) => [0, 5, 12, 18, 28].includes(v), 'GST must be 0, 5, 12, 18 or 28').nullable().optional(), parameters: labParametersSchema.optional(), testCode: z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9_-]+$/), testName: z.string().trim().min(2).max(180), category: z.string().trim().max(80).nullable().optional(), priority: z.enum(['routine', 'urgent', 'stat']).default('routine'), turnaroundHours: z.number().int().min(1).max(8760), price: z.number().min(0).max(9999999999.99) });
export const updateLaboratoryTestSchema = z.object({ gstRate: z.number().refine((v) => [0, 5, 12, 18, 28].includes(v), 'GST must be 0, 5, 12, 18 or 28').nullable().optional(), parameters: labParametersSchema.optional(), testName: z.string().trim().min(2).max(180).optional(), category: z.string().trim().max(80).nullable().optional(), priority: z.enum(['routine', 'urgent', 'stat']).optional(), turnaroundHours: z.number().int().min(1).max(8760).optional(), price: z.number().min(0).max(9999999999.99).optional() }).strict().refine((value) => Object.keys(value).length > 0, { message: 'Provide at least one catalog field to revise' });
export const laboratoryTestIdParamSchema = z.object({ id: z.coerce.number().int().positive() });
export const createLaboratoryOrderSchema = z.object({ patientId: positiveInt, testId: positiveInt, doctorId: positiveInt.nullable().optional(), priority: z.enum(['routine', 'urgent', 'stat']).default('routine'), clinicalNotes: z.string().trim().max(5000).nullable().optional() });
export const collectLaboratorySampleSchema = z.object({ specimenLabel: z.string().trim().min(2).max(80) });
export const cancelLaboratoryOrderSchema = z.object({ reason: z.string().trim().min(5).max(500) });
export const updateLaboratoryResultSchema = z.object({ status: z.literal('processing').optional(), resultValues: z.array(z.object({ name: z.string().trim().min(1).max(80), value: z.string().trim().max(60) })).max(40).optional(), resultValue: z.string().trim().min(1).max(5000).optional(), resultUnit: z.string().trim().max(60).nullable().optional(), referenceRange: z.string().trim().max(120).nullable().optional(), resultNotes: z.string().trim().max(5000).nullable().optional(),
  // release: the result is final and goes to the doctor now (no separate verify / release step).
  release: z.boolean().optional(), criticalResult: z.boolean().optional(), criticalReason: z.string().trim().max(500).nullable().optional() });
export const verifyLaboratoryResultSchema = z.object({ patientAndSpecimenChecked: z.literal(true), qualityControlChecked: z.literal(true), criticalResult: z.boolean(), criticalReason: z.string().trim().min(10).max(500).nullable() }).superRefine((value, context) => {
  if (value.criticalResult && !value.criticalReason) context.addIssue({ code: z.ZodIssueCode.custom, path: ['criticalReason'], message: 'Document why the result is critical' });
  if (!value.criticalResult && value.criticalReason) context.addIssue({ code: z.ZodIssueCode.custom, path: ['criticalReason'], message: 'Critical reason requires a critical result' });
});
export type VerifyLaboratoryResultInput = z.infer<typeof verifyLaboratoryResultSchema>;
export const createLaboratoryAddendumSchema = z.object({ reason: z.string().trim().min(5).max(500), addendum: z.string().trim().min(1).max(10000) });
export const createLaboratoryCommunicationSchema = z.object({ outcome: z.enum(['attempted', 'delivered']), method: z.enum(['phone', 'in_person', 'secure_message', 'other']), recipientName: z.string().trim().min(2).max(160), resultSummary: z.string().trim().min(5).max(1000), note: z.string().trim().max(1000).nullable().optional(), occurredAt: z.string().datetime({ offset: true }) });
export const laboratoryOrderIdParamSchema = z.object({ id: z.coerce.number().int().positive() });
export type CreateLaboratoryOrderInput = z.infer<typeof createLaboratoryOrderSchema>;
export type UpdateLaboratoryResultInput = z.infer<typeof updateLaboratoryResultSchema>;
export type CollectLaboratorySampleInput = z.infer<typeof collectLaboratorySampleSchema>;
export type CreateLaboratoryAddendumInput = z.infer<typeof createLaboratoryAddendumSchema>;
export type CreateLaboratoryTestInput = z.infer<typeof createLaboratoryTestSchema>;
export type UpdateLaboratoryTestInput = z.infer<typeof updateLaboratoryTestSchema>;
export type CreateLaboratoryCommunicationInput = z.infer<typeof createLaboratoryCommunicationSchema>;
export type LaboratoryWorklistInput = z.infer<typeof laboratoryWorklistSchema>;
export type LaboratoryCommunicationQueueInput = z.infer<typeof laboratoryCommunicationQueueSchema>;
