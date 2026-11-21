import { z } from 'zod';

export const visitIdSchema = z.object({
  id: z.coerce.number().int().positive(),
});

export const visitListSchema = z.object({
  date: z.string().date().optional(),
  fromDate: z.string().date().optional(),
  toDate: z.string().date().optional(),
  doctorId: z.coerce.number().int().positive().optional(),
  status: z.enum(['inside', 'done', 'all', 'waiting', 'consulting']).optional(),
  patientId: z.coerce.number().int().positive().optional(),
});

export const createOpCheckinSchema = z.object({
  patientId: z.number().int().positive(),
  doctorId: z.number().int().positive(),
  natureOfVisit: z.string().trim().min(2).max(60),
  purposeOfVisit: z.string().trim().min(2).max(255),
  referredBy: z.string().trim().max(120).nullable().optional(),
  appointmentId: z.number().int().positive().nullable().optional(),
  isMlc: z.boolean().optional().default(false),
  hadFood: z.boolean().optional().default(false),
  makeNewCheckin: z.boolean().optional().default(true),
  familyId: z.string().trim().max(40).nullable().optional(),
});

export type VisitListFilters = z.infer<typeof visitListSchema>;
export type CreateOpCheckinInput = z.infer<typeof createOpCheckinSchema> & { vitals?: z.infer<typeof vitalsSchema> };

/** Vitals as entered at reception; every field optional, ranges reject obvious typos. */
export const vitalsSchema = z.object({
  chiefComplaint: z.string().trim().max(500).nullable().optional(),
  bpSystolic: z.number().int().min(50).max(300).nullable().optional(),
  bpDiastolic: z.number().int().min(30).max(200).nullable().optional(),
  pulseRate: z.number().int().min(20).max(250).nullable().optional(),
  temperatureF: z.number().min(90).max(110).nullable().optional(),
  spo2: z.number().int().min(50).max(100).nullable().optional(),
  respiratoryRate: z.number().int().min(5).max(80).nullable().optional(),
  weightKg: z.number().min(0.5).max(400).nullable().optional(),
  heightCm: z.number().min(30).max(250).nullable().optional(),
  bloodSugarMgDl: z.number().int().min(20).max(800).nullable().optional(),
}).refine((v) => (v.bpSystolic == null) === (v.bpDiastolic == null), { message: 'Enter both BP values (systolic / diastolic)', path: ['bpDiastolic'] })
  .refine((v) => v.bpSystolic == null || v.bpDiastolic == null || v.bpSystolic > v.bpDiastolic, { message: 'Systolic BP must be higher than diastolic', path: ['bpSystolic'] });

export const createOpCheckinWithVitalsSchema = createOpCheckinSchema.extend({ vitals: vitalsSchema.optional() });

export const doctorQueueSchema = z.object({
  date: z.string().date().optional(),
  doctorId: z.coerce.number().int().positive().optional(),
});

export type VitalsInput = z.infer<typeof vitalsSchema>;
export type DoctorQueueQuery = z.infer<typeof doctorQueueSchema>;
