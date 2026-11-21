import { api } from '../../lib/api';

export type SessionStatus = 'scheduled' | 'open' | 'closed' | 'cancelled';
export type BookingStatus = 'booked' | 'arrived' | 'consulted' | 'absent' | 'cancelled' | 'refunded';
export type PaymentStatus = 'paid' | 'unpaid' | 'credit';
export type FeeSource = 'channelling' | 'opd' | 'surgery' | 'procedure' | 'other';
export const PAYMENT_METHODS = ['cash', 'card', 'upi', 'bank_transfer', 'cheque', 'online', 'other'] as const;

export interface ChannelDoctor { id: number; name: string; doctorCode: string; consultationRoom: string | null }
export interface ChannelSession {
  id: number; sessionCode: string; doctorId: number; doctorName: string | null; doctorCode: string | null; sessionDate: string; startTime: string; endTime: string | null;
  room: string | null; maxPatients: number; doctorFee: number; hospitalFee: number; totalFee: number; status: SessionStatus; lastBookingNumber: number; notes: string | null;
  cancelReason: string | null; bookedCount: number; availableCount: number; statusCounts: Record<string, number>;
}
export interface BookingSessionRef { id: number; sessionCode: string; sessionDate: string; startTime: string; room: string | null; status: SessionStatus; doctorId: number; doctorName: string | null }
export interface ChannelBooking {
  id: number; bookingRef: string; sessionId: number; bookingNumber: number; patientId: number; patientName: string | null; patientMrd: string | null;
  source: 'walk_in' | 'phone' | 'agent'; agentName: string | null; agentRef: string | null; doctorFee: number; hospitalFee: number; totalFee: number;
  paymentStatus: PaymentStatus; paymentMethod: string | null; paidAt: string | null; status: BookingStatus; arrivedAt: string | null; consultedAt: string | null;
  refundDue: boolean; refundAmount: number; refundMethod: string | null; refundedAt: string | null; cancelReason: string | null; cancelledAt: string | null; notes: string | null;
  createdAt: string; session: BookingSessionRef | null;
}
export interface BookingTransfer { id: number; fromSessionId: number; fromBookingNumber: number; toSessionId: number; toBookingNumber: number; reason: string | null; fromSession: string | null; toSession: string | null; createdAt: string }
export type BookingDetail = ChannelBooking & { transfers: BookingTransfer[]; doctorFeeEntry: { id: number; status: string; amount: number; payoutId: number | null } | null };
export type SessionDetail = ChannelSession & { bookings: ChannelBooking[] };
export interface SummaryFigures { bookings: number; cancelled: number; absent: number; consulted: number; paidCount: number; unpaidCount: number; creditCount: number; collected: number; refunded: number; net: number; doctorShare: number; hospitalShare: number; outstanding: number; refundDueCount: number }
export interface DailySummary { date: string; sessions: Array<ChannelSession & { summary: SummaryFigures }>; totals: SummaryFigures }

export interface FeeEntry { id: number; doctorId: number; doctorName: string | null; source: FeeSource; bookingId: number | null; patientId: number | null; patientName: string | null; reference: string; serviceDate: string; amount: number; status: 'due' | 'paid' | 'cancelled'; payoutId: number | null; notes: string | null; cancelReason: string | null }
export interface Payout { id: number; payoutNumber: string; doctorId: number; doctorName: string | null; payoutDate: string; totalAmount: number; paymentMethod: string; paymentReference: string | null; notes: string | null; status: 'paid' | 'cancelled'; cancelReason: string | null; createdAt: string }
export type PayoutDetail = Payout & { lines: Array<{ id: number; entryId: number; amount: number; entry: FeeEntry | null }> };
export interface FeeReportRow { doctorId: number; doctorName: string | null; accruedCount: number; accrued: number; dueInPeriod: number; paidInPeriod: number; cancelled: number; payoutCount: number; payoutsInPeriod: number; outstandingNow: number; bySource: Record<string, number> }
export interface FeeReport { from: string; to: string; doctors: FeeReportRow[]; totals: { accrued: number; dueInPeriod: number; paidInPeriod: number; payoutsInPeriod: number; outstandingNow: number } }

type Params = Record<string, string | number | undefined>;
const clean = (p: Params) => Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && v !== ''));
const get = async <T,>(url: string, params: Params = {}) => (await api.get<{ data: T }>(`/channelling${url}`, { params: clean(params) })).data.data;
const post = async <T,>(url: string, body: object) => (await api.post<{ data: T }>(`/channelling${url}`, body)).data.data;

export const channellingApi = {
  doctors: () => get<ChannelDoctor[]>('/doctors'),
  sessions: (p: Params = {}) => get<ChannelSession[]>('/sessions', p),
  session: (id: number) => get<SessionDetail>(`/sessions/${id}`),
  createSession: (body: object) => post<SessionDetail>('/sessions', body),
  updateSession: async (id: number, body: object) => (await api.patch<{ data: SessionDetail }>(`/channelling/sessions/${id}`, body)).data.data,
  setSessionStatus: (id: number, status: 'scheduled' | 'open' | 'closed') => post<SessionDetail>(`/sessions/${id}/status`, { status }),
  cancelSession: (id: number, reason: string) => post<SessionDetail & { cancelledBookings: number }>(`/sessions/${id}/cancel`, { reason }),
  bookings: (p: Params = {}) => get<ChannelBooking[]>('/bookings', p),
  booking: (id: number) => get<BookingDetail>(`/bookings/${id}`),
  createBooking: (body: object) => post<BookingDetail>('/bookings', body),
  markBooking: (id: number, status: 'arrived' | 'absent' | 'consulted') => post<BookingDetail>(`/bookings/${id}/mark`, { status }),
  settleBooking: (id: number, paymentMethod: string) => post<BookingDetail>(`/bookings/${id}/settle`, { paymentMethod }),
  cancelBooking: (id: number, body: object) => post<BookingDetail>(`/bookings/${id}/cancel`, body),
  refundBooking: (id: number, body: object) => post<BookingDetail>(`/bookings/${id}/refund`, body),
  transferBooking: (id: number, body: object) => post<BookingDetail>(`/bookings/${id}/transfer`, body),
  dailySummary: (p: Params = {}) => get<DailySummary>('/reports/daily-summary', p),
  feeEntries: (p: Params = {}) => get<FeeEntry[]>('/doctor-fees', p),
  createFeeEntry: (body: object) => post<FeeEntry>('/doctor-fees', body),
  cancelFeeEntry: (id: number, reason: string) => post<FeeEntry>(`/doctor-fees/${id}/cancel`, { reason }),
  feeReport: (p: Params) => get<FeeReport>('/doctor-fees/report', p),
  payouts: (p: Params = {}) => get<Payout[]>('/payouts', p),
  payout: (id: number) => get<PayoutDetail>(`/payouts/${id}`),
  createPayout: (body: object) => post<PayoutDetail>('/payouts', body),
  cancelPayout: (id: number, reason: string) => post<PayoutDetail>(`/payouts/${id}/cancel`, { reason }),
};

export const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
export const label = (v: string | null | undefined) => (v ? v.replace(/_/g, ' ') : '—');
export const hhmm = (t: string | null | undefined) => (t ? t.slice(0, 5) : '—');
export const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
