import { z } from 'zod';
import { CERTIFICATE_TYPES } from '../../database/entities/MedicalCertificateTemplate.js';

/** Placeholders accepted in template bodies, with a short description for the UI. */
export const PLACEHOLDERS: Record<string, string> = {
  'patient.name': 'Patient full name with title',
  'patient.age': 'Patient age on the issue date',
  'patient.gender': 'Patient gender',
  'patient.mrd': 'Patient MRD number',
  'doctor.name': 'Issuing doctor name',
  'doctor.qualification': 'Issuing doctor qualification',
  'doctor.registrationNumber': 'Issuing doctor medical registration number',
  fromDate: 'Certificate start date',
  toDate: 'Certificate end date',
  days: 'Number of days (inclusive of both dates)',
  diagnosis: 'Diagnosis',
  remarks: 'Remarks / clinical summary',
  date: 'Issue date',
  certificateNumber: 'Certificate number',
};
export const PLACEHOLDER_PATTERN = /\{\{\s*([A-Za-z][A-Za-z.]*)\s*\}\}/g;

export function placeholdersIn(body: string): string[] {
  return [...body.matchAll(PLACEHOLDER_PATTERN)].map((m) => m[1]);
}

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const id = z.coerce.number().int().positive();
const body = z.string().trim().min(1).max(20000).superRefine((value, ctx) => {
  const unknown = [...new Set(placeholdersIn(value).filter((p) => !Object.hasOwn(PLACEHOLDERS, p)))];
  if (unknown.length) ctx.addIssue({ code: 'custom', message: `Unknown placeholder(s): ${unknown.map((p) => `{{${p}}}`).join(', ')}` });
});

export const templateSchema = z.object({
  code: z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/, 'Use letters, digits, - or _'),
  name: z.string().trim().min(1).max(160),
  certificateType: z.enum(CERTIFICATE_TYPES),
  description: optionalText(255),
  body,
  isActive: z.boolean().default(true),
}).strict();
export const updateTemplateSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  certificateType: z.enum(CERTIFICATE_TYPES).optional(),
  description: optionalText(255),
  body: body.optional(),
  isActive: z.boolean().optional(),
}).strict().refine((v) => Object.keys(v).length > 0, 'Supply at least one field');
export const templateListQuerySchema = z.object({ active: z.enum(['true', 'false']).optional() });

const certificateFields = {
  templateId: id,
  patientId: id,
  doctorId: id,
  encounterId: id.nullable().optional(),
  admissionId: id.nullable().optional(),
  fromDate: z.iso.date().nullable().optional(),
  toDate: z.iso.date().nullable().optional(),
  diagnosis: optionalText(255),
  remarks: optionalText(2000),
};
const dateRule = <T extends { fromDate?: string | null; toDate?: string | null }>(v: T) => !v.fromDate || !v.toDate || v.toDate >= v.fromDate;
const dateRuleMessage = { path: ['toDate'], message: 'To date cannot be before from date' };
export const issueSchema = z.object(certificateFields).strict().refine(dateRule, dateRuleMessage);
export const previewSchema = z.object({ ...certificateFields, patientId: id.nullable().optional(), doctorId: id.nullable().optional() }).strict().refine(dateRule, dateRuleMessage);
export const revokeSchema = z.object({ reason: z.string().trim().min(3).max(500) }).strict();
export const certificateListQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(['issued', 'revoked']).optional(),
  certificateType: z.enum(CERTIFICATE_TYPES).optional(),
  patientId: id.optional(),
  doctorId: id.optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});
export const idParamSchema = z.object({ id });

export type TemplateInput = z.infer<typeof templateSchema>;
export type TemplateUpdate = z.infer<typeof updateTemplateSchema>;
export type IssueInput = z.infer<typeof issueSchema>;
export type PreviewInput = z.infer<typeof previewSchema>;
export type CertificateListQuery = z.infer<typeof certificateListQuerySchema>;
