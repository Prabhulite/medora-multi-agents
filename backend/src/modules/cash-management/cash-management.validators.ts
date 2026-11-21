import { z } from 'zod';

const twoDecimals = (v: number) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-7;
export const money = z.number().finite().nonnegative().max(999999999999.99).refine(twoDecimals, 'Use at most two decimal places');
const positiveMoney = z.number().finite().positive().max(999999999999.99).refine(twoDecimals, 'Use at most two decimal places');
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const requiredText = (max: number) => z.string().trim().min(1).max(max);
export const methodSchema = z.enum(['cash', 'cheque', 'card', 'slip']);
const id = z.coerce.number().int().positive();

export const idParamSchema = z.object({ id });

export const drawerSchema = z.object({
  code: z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9_.-]+$/, 'Use letters, numbers, dot, dash or underscore'),
  name: requiredText(120), location: optionalText(120), custodianUserId: id.nullable().optional(), notes: optionalText(500),
}).strict();
export const updateDrawerSchema = z.object({
  name: requiredText(120).optional(), location: optionalText(120), status: z.enum(['active', 'inactive']).optional(), notes: optionalText(500),
}).strict().refine((v) => Object.keys(v).length > 0, 'Supply at least one field');

const counted = z.object({ cash: money, cheque: money.default(0), card: money.default(0), slip: money.default(0) }).strict();
export const handoverSchema = z.object({
  toUserId: id, counted,
  denominations: z.record(z.string().regex(/^\d{1,5}$/, 'Denomination must be a whole number'), z.number().int().min(0).max(1000000)).nullable().optional(),
  notes: optionalText(500),
}).strict();

export const cashTxnSchema = z.object({
  drawerId: id, txnType: z.enum(['cash_in', 'cash_out']), method: methodSchema.default('cash'), amount: positiveMoney,
  category: requiredText(80), reason: requiredText(500), counterparty: optionalText(160),
}).strict();
export const reasonSchema = z.object({ reason: requiredText(500) }).strict();
export const noteSchema = z.object({ note: optionalText(500) }).strict();

export const adjustmentSchema = z.object({ drawerId: id, method: methodSchema, newBalance: money, reason: requiredText(500) }).strict();

export const transferSchema = z.object({ fromDrawerId: id, toDrawerId: id, method: methodSchema.default('cash'), amount: positiveMoney, notes: optionalText(500) })
  .strict().refine((v) => v.fromDrawerId !== v.toDrawerId, { path: ['toDrawerId'], message: 'Choose a different receiving drawer' });

export const voucherSchema = z.object({
  payeeName: requiredText(160), payeePhone: z.string().trim().max(30).regex(/^[0-9+\-\s()]*$/, 'Invalid phone number').nullable().optional(),
  departmentId: id.nullable().optional(), category: requiredText(80), purpose: requiredText(500), amount: positiveMoney,
}).strict();
export const payVoucherSchema = z.object({ drawerId: id }).strict();
export const returnVoucherSchema = z.object({ amount: positiveMoney, note: optionalText(500) }).strict();

const dateFilter = { from: z.iso.date().optional(), to: z.iso.date().optional() };
const rangeOk = (v: { from?: string; to?: string }) => !v.from || !v.to || v.from <= v.to;
const rangeMessage = { path: ['to'], message: 'To date must be on or after from date' };
export const listQuerySchema = z.object({ search: z.string().trim().max(80).optional(), status: z.string().trim().max(30).optional(), drawerId: id.optional(), txnType: z.enum(['cash_in', 'cash_out']).optional(), ...dateFilter }).refine(rangeOk, rangeMessage);
export const ledgerQuerySchema = z.object({ drawerId: id, from: z.iso.date(), to: z.iso.date() }).refine((v) => v.from <= v.to, { path: ['to'], message: 'To date must be on or after from date' });
export const reportRangeSchema = z.object(dateFilter).refine(rangeOk, rangeMessage);

export type DrawerInput = z.infer<typeof drawerSchema>;
export type DrawerUpdate = z.infer<typeof updateDrawerSchema>;
export type HandoverInput = z.infer<typeof handoverSchema>;
export type CashTxnInput = z.infer<typeof cashTxnSchema>;
export type AdjustmentInput = z.infer<typeof adjustmentSchema>;
export type TransferInput = z.infer<typeof transferSchema>;
export type VoucherInput = z.infer<typeof voucherSchema>;
export type ReturnVoucherInput = z.infer<typeof returnVoucherSchema>;
export type ListQuery = z.infer<typeof listQuerySchema>;
export type LedgerQuery = z.infer<typeof ledgerQuerySchema>;
export type ReportRange = z.infer<typeof reportRangeSchema>;
