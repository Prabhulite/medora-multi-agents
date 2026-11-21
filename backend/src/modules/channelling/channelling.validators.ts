import { z } from 'zod';

const money = z.number().finite().nonnegative().max(999999999999.99).refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-7, 'Use at most two decimal places');
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const time = z.string().trim().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'Use HH:MM time');
const id = z.coerce.number().int().positive();
const reason = z.string().trim().min(3).max(500);
export const PAYMENT_METHODS = ['cash', 'card', 'upi', 'bank_transfer', 'cheque', 'online', 'other'] as const;
const paymentMethod = z.enum(PAYMENT_METHODS);

export const idParamSchema = z.object({ id });

export const sessionSchema = z.object({
  doctorId: id, sessionDate: z.iso.date(), startTime: time, endTime: time.nullable().optional(), room: optionalText(80),
  maxPatients: z.number().int().min(1).max(500), doctorFee: money, hospitalFee: money, notes: optionalText(500),
}).strict().refine((v) => !v.endTime || v.endTime > v.startTime, { path: ['endTime'], message: 'End time must be after start time' });

export const updateSessionSchema = z.object({
  sessionDate: z.iso.date().optional(), startTime: time.optional(), endTime: time.nullable().optional(), room: optionalText(80),
  maxPatients: z.number().int().min(1).max(500).optional(), doctorFee: money.optional(), hospitalFee: money.optional(), notes: optionalText(500),
}).strict().refine((v) => Object.keys(v).length > 0, 'Supply at least one field');

export const sessionStatusSchema = z.object({ status: z.enum(['scheduled', 'open', 'closed']) }).strict();
export const cancelSessionSchema = z.object({ reason }).strict();

export const sessionQuerySchema = z.object({
  from: z.iso.date().optional(), to: z.iso.date().optional(), doctorId: id.optional(),
  status: z.enum(['scheduled', 'open', 'closed', 'cancelled']).optional(), search: z.string().trim().max(100).optional(),
});

export const bookingSchema = z.object({
  sessionId: id, patientId: id, source: z.enum(['walk_in', 'phone', 'agent']).default('walk_in'),
  agentName: optionalText(120), agentRef: optionalText(60),
  paymentStatus: z.enum(['paid', 'unpaid', 'credit']).default('paid'), paymentMethod: paymentMethod.nullable().optional(), notes: optionalText(500),
}).strict()
  .refine((v) => v.source !== 'agent' || !!v.agentName, { path: ['agentName'], message: 'Agent name is required for agent bookings' })
  .refine((v) => v.paymentStatus !== 'paid' || !!v.paymentMethod, { path: ['paymentMethod'], message: 'Payment method is required for paid bookings' });

export const bookingQuerySchema = z.object({
  from: z.iso.date().optional(), to: z.iso.date().optional(), sessionId: id.optional(), patientId: id.optional(), doctorId: id.optional(),
  status: z.enum(['booked', 'arrived', 'consulted', 'absent', 'cancelled', 'refunded']).optional(),
  paymentStatus: z.enum(['paid', 'unpaid', 'credit']).optional(), refundDue: z.enum(['true', 'false']).optional(), search: z.string().trim().max(100).optional(),
});

export const markBookingSchema = z.object({ status: z.enum(['arrived', 'absent', 'consulted']) }).strict();
export const settleBookingSchema = z.object({ paymentMethod }).strict();
export const cancelBookingSchema = z.object({ reason, refundAmount: money.default(0), refundMethod: paymentMethod.nullable().optional() }).strict()
  .refine((v) => v.refundAmount === 0 || !!v.refundMethod, { path: ['refundMethod'], message: 'Refund method is required when refunding' });
export const refundBookingSchema = z.object({ refundAmount: money.refine((v) => v > 0, 'Refund amount must be positive'), refundMethod: paymentMethod }).strict();
export const transferBookingSchema = z.object({ targetSessionId: id, reason: optionalText(500) }).strict();

export const dailySummaryQuerySchema = z.object({ date: z.iso.date().optional(), doctorId: id.optional() });

export const feeEntrySchema = z.object({
  doctorId: id, source: z.enum(['opd', 'surgery', 'procedure', 'other']), patientId: id.nullable().optional(),
  reference: z.string().trim().min(1).max(200), serviceDate: z.iso.date(), amount: money.refine((v) => v > 0, 'Amount must be positive'), notes: optionalText(500),
}).strict();
export const feeQuerySchema = z.object({
  doctorId: id.optional(), status: z.enum(['due', 'paid', 'cancelled']).optional(), source: z.enum(['channelling', 'opd', 'surgery', 'procedure', 'other']).optional(),
  from: z.iso.date().optional(), to: z.iso.date().optional(), search: z.string().trim().max(100).optional(),
});
export const cancelReasonSchema = z.object({ reason }).strict();

export const payoutSchema = z.object({
  doctorId: id, entryIds: z.array(z.number().int().positive()).min(1).max(500).refine((v) => new Set(v).size === v.length, 'Duplicate entries selected'),
  payoutDate: z.iso.date(), paymentMethod, paymentReference: optionalText(80), notes: optionalText(500),
}).strict();
export const payoutQuerySchema = z.object({ doctorId: id.optional(), status: z.enum(['paid', 'cancelled']).optional(), from: z.iso.date().optional(), to: z.iso.date().optional() });
export const feeReportQuerySchema = z.object({ from: z.iso.date(), to: z.iso.date(), doctorId: id.optional() }).refine((v) => v.from <= v.to, { path: ['to'], message: 'To date must be on or after from date' });

export type SessionInput = z.infer<typeof sessionSchema>;
export type SessionUpdate = z.infer<typeof updateSessionSchema>;
export type SessionQuery = z.infer<typeof sessionQuerySchema>;
export type BookingInput = z.infer<typeof bookingSchema>;
export type BookingQuery = z.infer<typeof bookingQuerySchema>;
export type CancelBookingInput = z.infer<typeof cancelBookingSchema>;
export type RefundBookingInput = z.infer<typeof refundBookingSchema>;
export type TransferBookingInput = z.infer<typeof transferBookingSchema>;
export type FeeEntryInput = z.infer<typeof feeEntrySchema>;
export type FeeQuery = z.infer<typeof feeQuerySchema>;
export type PayoutInput = z.infer<typeof payoutSchema>;
export type PayoutQuery = z.infer<typeof payoutQuerySchema>;
export type FeeReportQuery = z.infer<typeof feeReportQuerySchema>;
