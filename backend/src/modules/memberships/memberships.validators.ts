import { z } from 'zod';

const twoDecimals = (v: number) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-7;
const money = z.number().finite().nonnegative().max(999999999999.99).refine(twoDecimals, 'Use at most two decimal places');
const percent = z.number().finite().min(0).max(100).refine(twoDecimals, 'Use at most two decimal places');
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const id = z.number().int().positive();
const queryId = z.coerce.number().int().positive();

export const AREAS = ['opd', 'inpatient', 'pharmacy', 'laboratory', 'radiology'] as const;
export const KINDS = ['individual', 'family', 'corporate'] as const;
export const RELATIONS = ['self', 'spouse', 'child', 'parent', 'other'] as const;
const area = z.enum(AREAS);
const memberRelation = z.enum(['spouse', 'child', 'parent', 'other']);

const ruleSchema = z.object({ area, serviceCategoryId: id.nullable().optional(), discountPercent: percent }).strict();
const rulesSchema = z.array(ruleSchema).max(200).superRefine((rules, ctx) => {
  const seen = new Set<string>();
  rules.forEach((rule, index) => {
    const key = `${rule.area}:${rule.serviceCategoryId ?? 0}`;
    if (seen.has(key)) ctx.addIssue({ code: 'custom', path: [index], message: 'Duplicate discount rule for this area and service category' });
    seen.add(key);
  });
});

export const schemeSchema = z.object({
  code: z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/, 'Use letters, digits, - or _'),
  name: z.string().trim().min(1).max(160),
  kind: z.enum(KINDS),
  validityMonths: z.number().int().min(1).max(120),
  fee: money.default(0),
  maxMembers: z.number().int().min(1).max(500).optional(),
  description: optionalText(500),
  isActive: z.boolean().default(true),
  rules: rulesSchema.default([]),
}).strict().refine((v) => v.kind !== 'individual' || (v.maxMembers ?? 1) === 1, { path: ['maxMembers'], message: 'Individual schemes cover exactly one member' });
export const updateSchemeSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  validityMonths: z.number().int().min(1).max(120).optional(),
  fee: money.optional(),
  maxMembers: z.number().int().min(1).max(500).optional(),
  description: optionalText(500),
  isActive: z.boolean().optional(),
  rules: rulesSchema.optional(),
}).strict().refine((v) => Object.keys(v).length > 0, 'Supply at least one field');

const memberInput = z.object({ patientId: id, relation: memberRelation }).strict();
export const membershipSchema = z.object({
  schemeId: id,
  primaryPatientId: id,
  corporateName: optionalText(160),
  startDate: z.iso.date().optional(),
  feeAmount: money.optional(),
  feeReference: optionalText(80),
  notes: optionalText(500),
  members: z.array(memberInput).max(100).default([]),
}).strict();
export const updateMembershipSchema = z.object({ corporateName: optionalText(160), feeReference: optionalText(80), notes: optionalText(500) }).strict().refine((v) => Object.keys(v).length > 0, 'Supply at least one field');
export const addMemberSchema = memberInput;
export const removeMemberSchema = z.object({ reason: z.string().trim().min(3).max(500) }).strict();
export const renewSchema = z.object({ feeAmount: money.optional(), feeReference: optionalText(80) }).strict();
export const cancelSchema = z.object({ reason: z.string().trim().min(3).max(500) }).strict();
export const bulkMembersSchema = z.object({
  allOrNothing: z.boolean().default(true),
  rows: z.array(z.object({
    patientId: id.optional(),
    mrdNumber: z.string().trim().min(1).max(40).optional(),
    relation: memberRelation,
  }).strict().refine((r) => (r.patientId == null) !== (r.mrdNumber == null), 'Provide either patientId or mrdNumber')).min(1).max(500),
}).strict();

export const usageSchema = z.object({
  patientId: id,
  invoiceId: id,
  area,
  serviceCategoryId: id.nullable().optional(),
  grossAmount: money.nullable().optional(),
  discountAmount: money.refine((v) => v > 0, 'Discount amount must be greater than zero'),
  appliedOn: z.iso.date().optional(),
}).strict().refine((v) => v.grossAmount == null || v.discountAmount <= v.grossAmount, { path: ['discountAmount'], message: 'Discount cannot exceed the gross amount' });
export const reverseUsageSchema = z.object({ reason: z.string().trim().min(3).max(500) }).strict();

export const idParams = z.object({ id: queryId });
export const memberParams = z.object({ id: queryId, memberId: queryId });
export const patientParams = z.object({ patientId: queryId });
const optionalQueryId = z.preprocess((v) => (v === '' ? undefined : v), queryId.optional());
const optionalDate = z.preprocess((v) => (v === '' ? undefined : v), z.iso.date().optional());
export const schemeListQuery = z.object({ active: z.enum(['true', 'false']).optional(), kind: z.enum(KINDS).optional(), search: z.string().trim().max(100).optional() });
export const membershipListQuery = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['active', 'expired', 'cancelled']).optional()),
  kind: z.preprocess((v) => (v === '' ? undefined : v), z.enum(KINDS).optional()),
  schemeId: optionalQueryId, from: optionalDate, to: optionalDate,
});
export const memberListQuery = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['active', 'inactive', 'removed']).optional()),
  schemeId: optionalQueryId,
});
export const discountQuery = z.object({ patientId: queryId, area, serviceCategoryId: optionalQueryId });
export const usageListQuery = z.object({ from: optionalDate, to: optionalDate, schemeId: optionalQueryId, area: z.preprocess((v) => (v === '' ? undefined : v), area.optional()), invoiceId: optionalQueryId, status: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['recorded', 'reversed']).optional()) });
export const expiringQuery = z.object({ days: z.coerce.number().int().min(0).max(365).default(30) });
export const discountReportQuery = z.object({ from: z.iso.date(), to: z.iso.date(), schemeId: optionalQueryId, area: z.preprocess((v) => (v === '' ? undefined : v), area.optional()) }).refine((v) => v.from <= v.to, { path: ['to'], message: 'to must not precede from' });

export type SchemeInput = z.infer<typeof schemeSchema>;
export type SchemeUpdate = z.infer<typeof updateSchemeSchema>;
export type RuleInput = z.infer<typeof ruleSchema>;
export type MembershipInput = z.infer<typeof membershipSchema>;
export type MembershipUpdate = z.infer<typeof updateMembershipSchema>;
export type MemberInput = z.infer<typeof addMemberSchema>;
export type RenewInput = z.infer<typeof renewSchema>;
export type BulkMembersInput = z.infer<typeof bulkMembersSchema>;
export type UsageInput = z.infer<typeof usageSchema>;
export type MembershipListQuery = z.infer<typeof membershipListQuery>;
export type MemberListQuery = z.infer<typeof memberListQuery>;
export type DiscountQuery = z.infer<typeof discountQuery>;
export type UsageListQuery = z.infer<typeof usageListQuery>;
export type DiscountReportQuery = z.infer<typeof discountReportQuery>;
export type SchemeListQuery = z.infer<typeof schemeListQuery>;
