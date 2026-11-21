import { z } from 'zod';

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const id = z.coerce.number().int().positive();
export const SERVICE_POINT_KINDS = ['pharmacy', 'cashier', 'lab_collection', 'radiology', 'opd_registration', 'other'] as const;
export const TOKEN_STATUSES = ['waiting', 'called', 'serving', 'completed', 'skipped', 'cancelled'] as const;

const code = z.string().trim().min(2).max(30).regex(/^[A-Za-z0-9_-]+$/, 'Use letters, digits, hyphen or underscore').transform((v) => v.toUpperCase());
const prefix = z.string().trim().min(1).max(6).regex(/^[A-Za-z0-9-]+$/, 'Use letters, digits or hyphen').transform((v) => v.toUpperCase());

export const servicePointSchema = z.object({
  code, name: z.string().trim().min(1).max(120), kind: z.enum(SERVICE_POINT_KINDS), tokenPrefix: prefix, isActive: z.boolean().default(true),
  counters: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
}).strict();
export const updateServicePointSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(), kind: z.enum(SERVICE_POINT_KINDS).optional(), tokenPrefix: prefix.optional(), isActive: z.boolean().optional(),
}).strict().refine((v) => Object.keys(v).length > 0, 'Supply at least one field');
export const counterSchema = z.object({ name: z.string().trim().min(1).max(60), isActive: z.boolean().default(true) }).strict();
export const updateCounterSchema = z.object({ name: z.string().trim().min(1).max(60).optional(), isActive: z.boolean().optional() }).strict()
  .refine((v) => Object.keys(v).length > 0, 'Supply at least one field');

export const issueTokenSchema = z.object({
  servicePointId: id, patientId: id.nullable().optional(), referenceType: optionalText(30), referenceId: optionalText(60),
  priority: z.enum(['normal', 'priority']).default('normal'), notes: optionalText(255),
}).strict().refine((v) => !v.referenceId || !!v.referenceType, { path: ['referenceType'], message: 'Reference type is required with a reference id' });

export const callNextSchema = z.object({ completeCurrent: z.boolean().default(false) }).strict();
export const callTokenSchema = z.object({ counterId: id }).strict();
export const cancelTokenSchema = z.object({ reason: z.string().trim().min(3).max(255) }).strict();
export const transferTokenSchema = z.object({
  servicePointId: id, priority: z.enum(['normal', 'priority']).optional(), notes: optionalText(255),
}).strict();

export const idParamSchema = z.object({ id });
export const displayParamSchema = z.object({ servicePointCode: code });
export const servicePointListQuerySchema = z.object({ includeInactive: z.enum(['true', 'false']).optional() });
export const tokenListQuerySchema = z.object({
  servicePointId: id.optional(), counterId: id.optional(), status: z.enum(TOKEN_STATUSES).optional(), date: z.iso.date().optional(),
  search: z.string().trim().max(60).optional(),
});
export const reportQuerySchema = z.object({ from: z.iso.date(), to: z.iso.date(), servicePointId: id.optional() })
  .refine((v) => v.from <= v.to, { path: ['to'], message: 'To date must be on or after from date' });

export type ServicePointInput = z.infer<typeof servicePointSchema>;
export type ServicePointUpdate = z.infer<typeof updateServicePointSchema>;
export type CounterInput = z.infer<typeof counterSchema>;
export type CounterUpdate = z.infer<typeof updateCounterSchema>;
export type IssueTokenInput = z.infer<typeof issueTokenSchema>;
export type TransferTokenInput = z.infer<typeof transferTokenSchema>;
export type TokenListQuery = z.infer<typeof tokenListQuerySchema>;
export type ReportQuery = z.infer<typeof reportQuerySchema>;
