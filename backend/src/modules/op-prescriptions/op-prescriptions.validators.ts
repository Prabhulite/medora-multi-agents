import { z } from 'zod';

const text = (max: number) => z.string().trim().max(max).nullable().optional();

export const opPrescriptionItemSchema = z.object({
  medicationId: z.number().int().positive(),
  dosage: z.string().trim().min(1, 'Enter the dose').max(80),
  frequency: z.string().trim().min(1, 'Enter how often').max(80),
  durationDays: z.number().int().min(1).max(3650),
  quantity: z.number().int().min(1).max(100000),
  route: z.string().trim().min(2).max(40).default('oral'),
  instructions: text(500),
});

export const createOpPrescriptionSchema = z.object({
  patientId: z.number().int().positive(),
  visitId: z.number().int().positive().nullable().optional(),
  chiefComplaint: text(500),
  diagnosis: z.string().trim().min(2, 'Enter the diagnosis').max(500),
  examinationNotes: text(4000),
  investigations: text(1000),
  advice: text(4000),
  followUpDate: z.string().date().nullable().optional(),
  completeConsultation: z.boolean().optional().default(false),
  items: z.array(opPrescriptionItemSchema).min(1, 'Add at least one medicine').max(40),
}).refine((input) => new Set(input.items.map((item) => item.medicationId)).size === input.items.length, {
  message: 'The same medicine is listed twice; combine it into one line', path: ['items'],
});

export const listOpPrescriptionSchema = z.object({
  patientId: z.coerce.number().int().positive().optional(),
  visitId: z.coerce.number().int().positive().optional(),
}).refine((q) => q.patientId || q.visitId, 'Give a patient or visit');

export const cancelOpPrescriptionSchema = z.object({ reason: z.string().trim().min(3).max(300) });
export const opPrescriptionIdSchema = z.object({ id: z.coerce.number().int().positive() });

export type CreateOpPrescriptionInput = z.infer<typeof createOpPrescriptionSchema>;
