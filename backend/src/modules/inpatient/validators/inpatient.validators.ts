import { z } from 'zod';

export const admissionIdParamSchema = z.object({ id: z.coerce.number().int().positive() });
export const carePlanIdParamSchema = admissionIdParamSchema.extend({ planId: z.coerce.number().int().positive() });
export const dueCarePlanQuerySchema = z.object({ page: z.coerce.number().int().min(1).max(100000).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(10) });
export const pendingHandoffQuerySchema = dueCarePlanQuerySchema.extend({
  scope: z.enum(['all', 'mine']).default('all'),
  overdue: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
});
export const createCarePlanSchema = z.object({ problem: z.string().trim().min(2).max(500), goal: z.string().trim().min(2).max(1000), interventions: z.string().trim().min(2).max(10000), reviewAt: z.string().datetime({ offset: true }).nullable().optional() });
export const closeCarePlanSchema = z.object({ status: z.enum(['completed', 'discontinued']), reviewNote: z.string().trim().min(2).max(2000) });
export const continueCarePlanSchema = z.object({ reviewNote: z.string().trim().min(2).max(2000), nextReviewAt: z.string().datetime({ offset: true }) });
export const nursingHandoffIdParamSchema = admissionIdParamSchema.extend({ handoffId: z.coerce.number().int().positive() });
export const handoffIdParamSchema = z.object({ handoffId: z.coerce.number().int().positive() });
export const createNursingHandoffSchema = z.object({ recipientId: z.number().int().positive(), acknowledgementDueAt: z.string().datetime({ offset: true }), conditionSummary: z.string().trim().min(2).max(5000), pendingTasks: z.string().trim().min(2).max(5000), safetyConcerns: z.string().trim().max(5000).nullable().optional() });
export const handoffReceiverQuerySchema = z.object({ search: z.string().trim().min(2).max(80) });
export const reassignNursingHandoffSchema = z.object({ recipientId: z.number().int().positive(), reason: z.string().trim().min(5).max(500) });
export const escalateNursingHandoffSchema = z.object({ recipientId: z.number().int().positive(), reason: z.string().trim().min(5).max(500) });
export const transferBedSchema = z.object({ toBedId: z.number().int().positive(), reason: z.string().trim().min(2).max(500) });
export const medicationAdministrationSchema = z.object({
  prescriptionId: z.number().int().positive(), outcome: z.enum(['given', 'withheld', 'refused']), doseGiven: z.string().trim().max(80).nullable().optional(), route: z.string().trim().max(40).nullable().optional(), notes: z.string().trim().max(1000).nullable().optional(),
  // Bedside barcode scans (wristband, medicine pack); a reason when they were skipped; confirmation of an early dose.
  patientScan: z.string().trim().max(80).nullable().optional(),
  medicineScan: z.string().trim().max(80).nullable().optional(),
  scanSkipReason: z.string().trim().max(300).nullable().optional(),
  confirmEarly: z.boolean().optional().default(false),
}).superRefine((value, context) => {
  if (value.outcome === 'given' && !value.doseGiven) context.addIssue({ code: z.ZodIssueCode.custom, path: ['doseGiven'], message: 'Dose is required when medication is given' });
  if (value.outcome !== 'given' && !value.notes) context.addIssue({ code: z.ZodIssueCode.custom, path: ['notes'], message: 'Reason is required when medication is not given' });
});
const medicationDecisionSchema = z.discriminatedUnion('decision', [
  z.object({ prescriptionId: z.number().int().positive(), decision: z.literal('continue'), instructions: z.string().trim().min(2).max(1000) }),
  z.object({ prescriptionId: z.number().int().positive(), decision: z.literal('stop'), reason: z.string().trim().min(5).max(1000) }),
]);
const homeMedicationDecisionSchema = z.discriminatedUnion('decision', [
  z.object({ homeMedicationId: z.number().int().positive(), decision: z.literal('continue'), instructions: z.string().trim().min(2).max(1000), changeReason: z.string().trim().min(5).max(1000).optional() }),
  z.object({ homeMedicationId: z.number().int().positive(), decision: z.literal('stop'), reason: z.string().trim().min(5).max(1000) }),
]);
const dischargeText = z.string().trim().max(5000).nullable().optional();
/** Sections of a full discharge summary; all optional so short stays can be discharged quickly. */
export const dischargeDetailsSchema = z.object({
  presentingComplaints: dischargeText, historyAndExamination: dischargeText, pastHistory: dischargeText, generalExamination: dischargeText,
  treatmentGiven: dischargeText, proceduresDone: dischargeText,
  conditionAtDischarge: dischargeText, dietAndActivity: dischargeText, warningSigns: dischargeText,
  reviewDate: z.iso.date().nullable().optional(),
  // Medicines to take at home, as prescribed at discharge (printed as a table on the discharge summary).
  medications: z.array(z.object({
    medicineName: z.string().trim().min(1, 'Medicine name is required').max(160),
    dose: z.string().trim().max(60).nullable().optional(),
    frequency: z.string().trim().max(40).nullable().optional(),
    timing: z.string().trim().max(40).nullable().optional(),
    days: z.number().int().min(0).max(365).nullable().optional(),
    instructions: z.string().trim().max(300).nullable().optional(),
  }).strict()).max(30).optional(),
}).strict();
/** Correcting a discharge summary after discharge: the printed sections only (medicine decisions stay as recorded). */
export const dischargeSummaryEditSchema = z.object({ dischargeSummary: z.string().trim().min(2).max(10000), details: dischargeDetailsSchema.nullable().optional(), dischargeDiagnosis: z.string().trim().max(5000).nullable().optional(), dischargeMedications: z.string().trim().max(5000).nullable().optional(), followUpInstructions: z.string().trim().max(5000).nullable().optional(), reason: z.string().trim().min(3, 'Say briefly what was corrected').max(500) });
export const dischargeSummarySchema = z.object({ dischargeSummary: z.string().trim().min(2).max(10000), details: dischargeDetailsSchema.nullable().optional(), dischargeDiagnosis: z.string().trim().max(5000).nullable().optional(), dischargeMedications: z.string().trim().max(5000).nullable().optional(), followUpInstructions: z.string().trim().max(5000).nullable().optional(), medicationsReviewed: z.literal(true), medicationReview: z.array(medicationDecisionSchema).max(500), homeMedicationsReviewed: z.literal(true), homeMedicationReview: z.array(homeMedicationDecisionSchema).max(500) });
const admissionHomeMedicationDecisionSchema = z.discriminatedUnion('decision', [
  z.object({ homeMedicationId: z.number().int().positive(), decision: z.literal('continue') }),
  z.object({ homeMedicationId: z.number().int().positive(), decision: z.literal('hold'), reason: z.string().trim().min(5).max(1000) }),
  z.object({ homeMedicationId: z.number().int().positive(), decision: z.literal('stop'), reason: z.string().trim().min(5).max(1000) }),
]);
export const admissionMedicationReviewSchema = z.object({ homeMedicationsReviewed: z.literal(true), homeMedicationReview: z.array(admissionHomeMedicationDecisionSchema).max(500) });
export const nursingObservationSchema = z.object({ temperatureC: z.number().min(25).max(45).nullable().optional(), pulseBpm: z.number().int().min(20).max(250).nullable().optional(), systolicBp: z.number().int().min(40).max(300).nullable().optional(), diastolicBp: z.number().int().min(20).max(200).nullable().optional(), spo2Percent: z.number().int().min(0).max(100).nullable().optional(), notes: z.string().trim().max(4000).nullable().optional() }).refine((value) => Object.values(value).some((item) => item !== null && item !== undefined && item !== ''), 'Record at least one observation');
export const createAdmissionSchema = z.object({
  patientId: z.number().int().positive(), bedId: z.number().int().positive(),
  doctorId: z.number().int().positive().nullable().optional(), departmentId: z.number().int().positive().nullable().optional(),
  reason: z.string().trim().max(255).nullable().optional(), notes: z.string().trim().max(4000).nullable().optional(),
});
export const admissionListQuerySchema = z.object({ status: z.enum(['admitted', 'transferred', 'discharged']).optional(), patientId: z.coerce.number().int().positive().optional() });
export const createWardSchema = z.object({ code: z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9_-]+$/, 'Code may use letters, numbers, - and _'), name: z.string().trim().min(2).max(120), wardType: z.string().trim().min(2).max(40).default('general'), floor: z.number().int().min(0).max(200).default(0) });
export const updateWardSchema = z.object({ name: z.string().trim().min(2).max(120).optional(), wardType: z.string().trim().min(2).max(40).optional(), floor: z.number().int().min(0).max(200).optional(), isActive: z.boolean().optional() }).refine((v) => Object.keys(v).length > 0, 'Nothing to change');
export const addBedsSchema = z.object({ numbers: z.array(z.string().trim().min(1).max(40)).min(1).max(100) }).refine((v) => new Set(v.numbers.map((n) => n.toLowerCase())).size === v.numbers.length, { message: 'A bed number is listed twice', path: ['numbers'] });
export const updateBedSchema = z.object({ number: z.string().trim().min(1).max(40).optional(), status: z.enum(['available', 'maintenance']).optional(), isActive: z.boolean().optional() }).refine((v) => Object.keys(v).length > 0, 'Nothing to change');
export const wardIdParamSchema = z.object({ id: z.coerce.number().int().positive() });
export type CreateAdmissionInput = z.infer<typeof createAdmissionSchema>;
