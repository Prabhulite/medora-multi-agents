import { z } from 'zod';

const text = (max: number) => z.string().trim().max(max).nullable().optional();

export const opPrescriptionItemSchema = z.object({
  // A catalog medicine (medicationId), or a medicine typed by the doctor that the hospital does not stock (medicineName):
  // the patient buys it outside, so pharmacy never dispenses or bills it.
  medicationId: z.number().int().positive().nullable().optional(),
  medicineName: z.string().trim().min(2, 'Type the medicine name').max(160).nullable().optional(),
  dosage: z.string().trim().min(1, 'Enter the dose').max(80),
  frequency: z.string().trim().min(1, 'Enter how often').max(80),
  durationDays: z.number().int().min(1).max(3650),
  quantity: z.number().int().min(1).max(100000),
  route: z.string().trim().min(2).max(40).default('oral'),
  instructions: text(500),
}).refine((item) => Boolean(item.medicationId) !== Boolean(item.medicineName), {
  message: 'Choose a medicine from the catalog, or type its name (not both)', path: ['medicineName'],
});

/** Same medicine twice = same catalog id, or the same typed name (case/spacing ignored). */
export const itemKey = (item: { medicationId?: number | null; medicineName?: string | null }) =>
  item.medicationId ? `id:${item.medicationId}` : `name:${(item.medicineName ?? '').toLowerCase().replace(/\s+/g, ' ').trim()}`;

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
  items: z.array(opPrescriptionItemSchema).max(40),
  // Tests the doctor orders with this prescription; each becomes a laboratory / radiology order for the patient.
  labTestIds: z.array(z.number().int().positive()).max(30).optional().default([]),
  radiologyStudies: z.array(z.object({ modalityId: z.number().int().positive(), studyName: z.string().trim().min(2).max(160) })).max(20).optional().default([]),
  orderPriority: z.enum(['routine', 'urgent', 'stat']).optional().default('routine'),
  /** Needed when the safety review finds a serious alert (interaction, overdose, age): why the doctor goes ahead. */
  safetyOverrideReason: z.string().trim().max(500).nullable().optional(),
}).refine((input) => new Set(input.items.map(itemKey)).size === input.items.length, {
  message: 'The same medicine is listed twice; combine it into one line', path: ['items'],
}).refine((input) => new Set(input.labTestIds).size === input.labTestIds.length, {
  message: 'The same laboratory test is listed twice', path: ['labTestIds'],
});

export const listOpPrescriptionSchema = z.object({
  patientId: z.coerce.number().int().positive().optional(),
  visitId: z.coerce.number().int().positive().optional(),
}).refine((q) => q.patientId || q.visitId, 'Give a patient or visit');

export const cancelOpPrescriptionSchema = z.object({ reason: z.string().trim().min(3).max(300) });
export const opPrescriptionIdSchema = z.object({ id: z.coerce.number().int().positive() });

export type CreateOpPrescriptionInput = z.infer<typeof createOpPrescriptionSchema>;

/** Live safety review while the doctor builds the prescription (nothing is saved). */
export const safetyCheckSchema = z.object({
  patientId: z.number().int().positive(),
  items: z.array(z.object({
    medicationId: z.number().int().positive().nullable().optional(),
    medicineName: z.string().trim().max(160).nullable().optional(),
    dosage: z.string().trim().max(80).nullable().optional(),
    frequency: z.string().trim().max(80).nullable().optional(),
  })).max(40),
});
