import { api } from '../../lib/api';

export type PartnerType = 'collecting_centre' | 'agency' | 'online_agent';
export type ReceiptKind = 'deposit' | 'credit_note' | 'debit_note' | 'payment_to_partner';
export interface PartnerRef { id: number; code: string; name: string; partnerType: PartnerType; phone?: string | null; address?: string | null }
export interface Partner {
  id: number; partnerType: PartnerType; code: string; name: string; contactPerson: string | null; phone: string | null; email: string | null; address: string | null;
  creditLimit: number; commissionPercent: number; isActive: boolean; notes: string | null; balance: number; availableCredit: number;
  commissionDue?: number; commissionDueBills?: number;
}
export interface ReferenceBook {
  id: number; partnerId: number; bookNumber: string; startNumber: number; endNumber: number; issuedOn: string; status: 'active' | 'closed' | 'cancelled'; notes: string | null;
  partner?: PartnerRef | null; leaves: number; usedCount: number; unusedCount: number;
}
export interface ReferenceBookDetail extends ReferenceBook {
  used: { id: number; billNumber: string; referenceNumber: number; status: string; patientName: string; billDate: string }[];
  unusedNumbers: number[];
}
export interface BillLine { id: number; lineType: 'service' | 'lab_test' | 'manual'; itemCode: string | null; description: string; quantity: number; unitPrice: number; lineTotal: number; refunded: boolean; refundReason: string | null }
export interface Bill {
  id: number; billNumber: string; partnerId: number; referenceBookId: number | null; referenceNumber: number | null; patientId: number | null; patientName: string; patientPhone: string | null;
  referringDoctor: string | null; billDate: string; grossTotal: number; commissionPercent: number; commissionAmount: number; refundedAmount: number; netTotal: number;
  status: 'active' | 'cancelled' | 'refunded'; payoutId: number | null; notes: string | null; cancelReason: string | null; cancelledAt: string | null; createdAt: string;
  partner?: PartnerRef | null;
}
export interface BillDetail extends Bill { lines: BillLine[]; referenceBookNumber: string | null }
export interface Receipt {
  id: number; receiptNumber: string; partnerId: number; kind: ReceiptKind; receiptDate: string; amount: number; paymentMethod: string | null; reference: string | null; reason: string | null;
  status: 'active' | 'cancelled'; cancelReason: string | null; createdAt: string; partner?: PartnerRef | null;
}
export interface Payout { id: number; payoutNumber: string; partnerId: number; payoutDate: string; periodTo: string; amount: number; billCount: number; settlementMode: string; reference: string | null; partner?: PartnerRef | null }
export interface CatalogItem { lineType: 'service' | 'lab_test'; id: number; code: string; name: string; price: number }
export interface StatementEntry { id: number; entryDate: string; entryType: string; documentNumber: string; description: string; debit: number; credit: number; balance: number }
export interface Statement { partner: Partner; from: string | null; to: string | null; openingBalance: number; totalDebit: number; totalCredit: number; closingBalance: number; entries: StatementEntry[] }
export interface OutstandingRow { id: number; code: string; name: string; partnerType: PartnerType; isActive: boolean; creditLimit: number; commissionPercent: number; balance: number; availableCredit: number; lastActivity: string | null }
export interface BillsByPartnerRow { partnerId: number; code: string; name: string; partnerType: PartnerType; billCount: number; cancelledCount: number; refundedCount: number; grossTotal: number; cancelledTotal: number; refundedTotal: number; netTotal: number; commissionTotal: number }
export interface CommissionDueRow { partnerId: number; code: string; name: string; partnerType: PartnerType; commissionPercent: number; billCount: number; netBilled: number; commissionDue: number; oldestBill: string | null }

type Params = Record<string, string | number | undefined>;
const clean = (params: Params) => Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
const BASE = '/referral-partners';
const get = async <T>(path: string, params: Params = {}) => (await api.get<{ data: T }>(`${BASE}${path}`, { params: clean(params) })).data.data;
const post = async <T>(path: string, body: object) => (await api.post<{ data: T }>(`${BASE}${path}`, body)).data.data;
const patch = async <T>(path: string, body: object) => (await api.patch<{ data: T }>(`${BASE}${path}`, body)).data.data;

export const referralPartnersApi = {
  catalog: (search?: string) => get<CatalogItem[]>('/catalog', { search }),
  partners: (params: Params = {}) => get<Partner[]>('/partners', params),
  partner: (id: number) => get<Partner>(`/partners/${id}`),
  createPartner: (input: object) => post<Partner>('/partners', input),
  updatePartner: (id: number, input: object) => patch<Partner>(`/partners/${id}`, input),
  updateCreditLimit: (id: number, creditLimit: number) => patch<Partner>(`/partners/${id}/credit-limit`, { creditLimit }),
  books: (params: Params = {}) => get<ReferenceBook[]>('/reference-books', params),
  book: (id: number) => get<ReferenceBookDetail>(`/reference-books/${id}`),
  createBook: (input: object) => post<ReferenceBook>('/reference-books', input),
  setBookStatus: (id: number, status: string) => patch<ReferenceBook>(`/reference-books/${id}/status`, { status }),
  bills: (params: Params = {}) => get<Bill[]>('/bills', params),
  bill: (id: number) => get<BillDetail>(`/bills/${id}`),
  createBill: (input: object) => post<BillDetail>('/bills', input),
  cancelBill: (id: number, reason: string) => post<BillDetail>(`/bills/${id}/cancel`, { reason }),
  refundBill: (id: number, lineIds: number[], reason: string) => post<BillDetail>(`/bills/${id}/refund`, { lineIds, reason }),
  receipts: (params: Params = {}) => get<Receipt[]>('/receipts', params),
  receipt: (id: number) => get<Receipt>(`/receipts/${id}`),
  createReceipt: (kind: ReceiptKind, input: object) => post<Receipt>({ deposit: '/deposits', credit_note: '/credit-notes', debit_note: '/debit-notes', payment_to_partner: '/payments-to-partner' }[kind], input),
  cancelReceipt: (id: number, reason: string) => post<Receipt>(`/receipts/${id}/cancel`, { reason }),
  payouts: (partnerId?: number) => get<Payout[]>('/commission-payouts', { partnerId }),
  createPayout: (input: object) => post<Payout & { balance: number }>('/commission-payouts', input),
  statement: (partnerId: number, from?: string, to?: string) => get<Statement>('/reports/statement', { partnerId, from, to }),
  outstanding: (type?: string) => get<OutstandingRow[]>('/reports/outstanding', { type }),
  billsByPartner: (from?: string, to?: string, type?: string) => get<BillsByPartnerRow[]>('/reports/bills-by-partner', { from, to, type }),
  commissionDue: (partnerId?: number) => get<CommissionDueRow[]>('/reports/commission-due', { partnerId }),
};
