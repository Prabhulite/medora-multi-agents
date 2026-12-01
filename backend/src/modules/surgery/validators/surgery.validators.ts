import { z } from 'zod';

export const surgeryCaseIdSchema = z.object({ id: z.coerce.number().int().positive() });
export const surgeryListSchema = z.object({ status: z.enum(['scheduled', 'in_progress', 'completed', 'cancelled']).optional(), patientId: z.coerce.number().int().positive().optional() });
export const scheduleSurgerySchema = z.object({ patientId: z.number().int().positive(), surgeonId: z.number().int().positive(), roomId: z.number().int().positive(), procedure: z.string().trim().min(3).max(255), plannedStart: z.string().datetime({ offset: true }), plannedEnd: z.string().datetime({ offset: true }) }).refine((value) => new Date(value.plannedEnd).getTime() > new Date(value.plannedStart).getTime(), { path: ['plannedEnd'], message: 'End must be after start' });
/** Edit the OT record of a completed surgery. */
export const surgeryNotesSchema = z.object({ outcomeNote: z.string().trim().min(3).max(10000).optional(), anaesthesiaType: z.string().trim().max(60).nullable().optional(), operativeNotes: z.string().trim().max(20000).nullable().optional(), implants: z.string().trim().max(5000).nullable().optional() }).strict().refine((v) => Object.keys(v).length > 0, 'Nothing to change');
export const surgeryActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start') }),
  z.object({ action: z.literal('complete'), outcomeNote: z.string().trim().min(3).max(10000), anaesthesiaType: z.string().trim().max(60).nullable().optional(), operativeNotes: z.string().trim().max(20000).nullable().optional(), implants: z.string().trim().max(5000).nullable().optional() }),
  z.object({ action: z.literal('cancel'), reason: z.string().trim().min(3).max(1000) }),
]);
export const roomListSchema = z.object({ all: z.enum(['1', 'true']).optional() });
export const createRoomSchema = z.object({ code: z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9 ._/-]+$/, 'Use letters, numbers, space, . _ / -'), name: z.string().trim().min(2).max(120) });
export const updateRoomSchema = z.object({ name: z.string().trim().min(2).max(120).optional(), isActive: z.boolean().optional() }).refine((value) => Object.keys(value).length > 0, { message: 'Nothing to update' });
export type CreateRoomInput = z.infer<typeof createRoomSchema>;
export type UpdateRoomInput = z.infer<typeof updateRoomSchema>;
export type ScheduleSurgeryInput = z.infer<typeof scheduleSurgerySchema>;
export type SurgeryActionInput = z.infer<typeof surgeryActionSchema>;
