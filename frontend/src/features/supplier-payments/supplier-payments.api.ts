import { api } from '../../lib/api';

export type VoucherStatus = 'draft' | 'approved' | 'settled' | 'rejected' | 'cancelled';
export type PaymentMethod = 'cash' | 'cheque' | 'bank_transfer';
export type AgeBucket = 'd0_30' | 'd31_60' | 'd61_90' | 'd90_plus';
export interface SupplierOption { id: number; code: string; name: string; isActive: boolean }
export interface DueInvoice { id: number; supplierId: number; supplierName: string; supplierCode: string; invoiceNumber: string; invoiceDate: string; dueDate: string | null; orderNumber: string | null; amount: number; paid: number; reserved: number; outstanding: number; available: number; ageDays: number; overdueDays: number | null; bucket: AgeBucket }
export interface SupplierDue { supplierId: number; supplierName: string; supplierCode: string; invoiceCount: number; d0_30: number; d31_60: number; d61_90: number; d90_plus: number; outstanding: number; reserved: number }
export interface DuesReport { asOf: string; invoices: DueInvoice[]; suppliers: SupplierDue[]; totals: Record<AgeBucket | 'outstanding', number> }
export interface Voucher {
  id: number; voucherNumber: string; supplierId: number; supplierName: string; supplierCode: string; supplierAddress: string | null; voucherDate: string; status: VoucherStatus;
  paymentMethod: PaymentMethod; chequeNumber: string | null; chequeDate: string | null; bankName: string | null; bankReference: string | null; payeeName: string | null; acPayeeOnly: boolean;
  totalAmount: number; notes: string | null; lineCount: number;
  preparedByUserId: number | null; preparedByName: string | null; preparedAt: string;
  approvedByUserId: number | null; approvedByName: string | null; approvedAt: string | null; approvalComments: string | null;
  rejectedByName: string | null; rejectedAt: string | null; rejectionReason: string | null;
  settledByUserId: number | null; settledByName: string | null; settledAt: string | null; paidOn: string | null; settlementComments: string | null;
  cancelledByName: string | null; cancelledAt: string | null; cancellationReason: string | null;
}
export interface VoucherLine { id: number; supplierInvoiceId: number; amount: number; supplierInvoicePaymentId: number | null; invoiceNumber: string; invoiceDate: string; dueDate: string | null; orderNumber: string | null; invoiceAmount: number; paidAmount: number; reservedElsewhere: number; balance: number }
export type VoucherDetail = Voucher & { lines: VoucherLine[] };
export interface StatusSummaryRow { status: VoucherStatus; count: number; total: number }
export interface PaymentRow { id: number; paidOn: string; amount: number; method: string; reference: string | null; supplierInvoiceId: number; invoiceNumber: string; supplierId: number; supplierName: string; voucherId: number | null; voucherNumber: string | null; chequeNumber: string | null; recordedByName: string | null; source: 'voucher' | 'direct' }
export interface PaymentsReport { from: string; to: string; payments: PaymentRow[]; byMethod: Record<string, number>; total: number }
export interface PaymentDetails { paymentMethod: PaymentMethod; chequeNumber?: string | null; chequeDate?: string | null; bankName?: string | null; bankReference?: string | null; payeeName?: string | null; acPayeeOnly?: boolean }
export type VoucherInput = PaymentDetails & { supplierId: number; voucherDate: string; notes?: string | null; lines: Array<{ supplierInvoiceId: number; amount: number }> };
export type SettleInput = PaymentDetails & { paidOn: string; comments?: string | null };

const clean = (params: Record<string, string | number | undefined>) => Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
export const supplierPaymentsApi = {
  async suppliers() { return (await api.get<{ data: SupplierOption[] }>('/supplier-payments/suppliers')).data.data; },
  async dues(params: { supplierId?: number; asOf?: string } = {}) { return (await api.get<{ data: DuesReport }>('/supplier-payments/dues', { params: clean(params) })).data.data; },
  async list(params: { status?: VoucherStatus; supplierId?: number; search?: string; from?: string; to?: string } = {}) { return (await api.get<{ data: Voucher[] }>('/supplier-payments/vouchers', { params: clean(params) })).data.data; },
  async get(id: number) { return (await api.get<{ data: VoucherDetail }>(`/supplier-payments/vouchers/${id}`)).data.data; },
  async create(input: VoucherInput) { return (await api.post<{ data: VoucherDetail }>('/supplier-payments/vouchers', input)).data.data; },
  async update(id: number, input: VoucherInput) { return (await api.put<{ data: VoucherDetail }>(`/supplier-payments/vouchers/${id}`, input)).data.data; },
  async approve(id: number, comments: string | null) { return (await api.post<{ data: VoucherDetail }>(`/supplier-payments/vouchers/${id}/approve`, { comments })).data.data; },
  async reject(id: number, reason: string) { return (await api.post<{ data: VoucherDetail }>(`/supplier-payments/vouchers/${id}/reject`, { reason })).data.data; },
  async cancel(id: number, reason: string) { return (await api.post<{ data: VoucherDetail }>(`/supplier-payments/vouchers/${id}/cancel`, { reason })).data.data; },
  async settle(id: number, input: SettleInput) { return (await api.post<{ data: VoucherDetail }>(`/supplier-payments/vouchers/${id}/settle`, input)).data.data; },
  async statusSummary(params: { from?: string; to?: string } = {}) { return (await api.get<{ data: StatusSummaryRow[] }>('/supplier-payments/reports/status-summary', { params: clean(params) })).data.data; },
  async payments(params: { from: string; to: string; supplierId?: number }) { return (await api.get<{ data: PaymentsReport }>('/supplier-payments/reports/payments', { params: clean(params) })).data.data; },
};
