import { z } from 'zod';

export const idSchema = z.object({ id: z.coerce.number().int().positive() });
const price = z.number().min(0).max(1_000_000).nullable().optional();
export const catalogSchema = z.object({ code: z.string().trim().min(1).max(40), name: z.string().trim().min(1).max(160), price });
export const updateVaccineSchema = z.object({ name: z.string().trim().min(1).max(160).optional(), price, isActive: z.boolean().optional() })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
/** Several vaccines given at one visit: one patient and date, one line per vaccine. */
export const batchRecordSchema = z.object({
  patientId: z.number().int().positive(), administeredOn: z.iso.date(), remarks: z.string().trim().max(500).nullable().optional(),
  items: z.array(z.object({
    vaccineId: z.number().int().positive(), doseNumber: z.number().int().min(1).max(100),
    nextDueOn: z.iso.date().nullable().optional(), lotNumber: z.string().trim().max(120).nullable().optional(),
  })).min(1, 'Add at least one vaccine').max(15),
}).superRefine((value, ctx) => {
  const seen = new Set<string>();
  value.items.forEach((item, index) => {
    const key = `${item.vaccineId}-${item.doseNumber}`;
    if (seen.has(key)) ctx.addIssue({ code: 'custom', path: ['items', index], message: 'The same vaccine and dose is listed twice' });
    seen.add(key);
    if (item.nextDueOn && item.nextDueOn < value.administeredOn) ctx.addIssue({ code: 'custom', path: ['items', index, 'nextDueOn'], message: 'Due date must be on or after administration' });
  });
});
export const recordSchema = z.object({
  patientId: z.number().int().positive(), vaccineId: z.number().int().positive(),
  doseNumber: z.number().int().min(1).max(100), administeredOn: z.iso.date(),
  nextDueOn: z.iso.date().nullable().optional(), lotNumber: z.string().trim().max(120).nullable().optional(),
  remarks: z.string().trim().max(500).nullable().optional(),
}).refine((value) => !value.nextDueOn || value.nextDueOn >= value.administeredOn, { path: ['nextDueOn'], message: 'Due date must be on or after administration' });
export const reportSchema = z.object({ from: z.iso.date().optional(), to: z.iso.date().optional(), vaccineId: z.coerce.number().int().positive().optional() }).refine((v) => !v.from || !v.to || v.from <= v.to, 'From date must be before to date');
