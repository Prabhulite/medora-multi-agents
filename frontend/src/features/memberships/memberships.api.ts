import { api } from '../../lib/api';

export type Area = 'opd' | 'inpatient' | 'pharmacy' | 'laboratory' | 'radiology';
export type Kind = 'individual' | 'family' | 'corporate';
export type Relation = 'self' | 'spouse' | 'child' | 'parent' | 'other';
export const AREAS: Area[] = ['opd', 'inpatient', 'pharmacy', 'laboratory', 'radiology'];
export const AREA_LABELS: Record<Area, string> = { opd: 'OPD', inpatient: 'Inpatient', pharmacy: 'Pharmacy', laboratory: 'Laboratory', radiology: 'Radiology' };
export const KINDS: Kind[] = ['individual', 'family', 'corporate'];
export const MEMBER_RELATIONS: Exclude<Relation, 'self'>[] = ['spouse', 'child', 'parent', 'other'];

export interface DiscountRule { id?: number; area: Area; serviceCategoryId: number | null; serviceCategoryName?: string | null; discountPercent: number }
export interface Scheme { id: number; code: string; name: string; kind: Kind; validityMonths: number; fee: number; maxMembers: number; description: string | null; isActive: boolean; rules: DiscountRule[]; activeMemberships?: number }
export interface ServiceCategoryOption { id: number; code: string; name: string }
export interface MembershipRow { id: number; membershipNumber: string; schemeId: number; schemeCode: string; schemeName: string; kind: Kind; maxMembers: number; primaryPatientId: number; primaryMrdNumber: string; primaryPatientName: string; corporateName: string | null; startDate: string; endDate: string; status: 'active' | 'expired' | 'cancelled'; feeAmount: number; feeReference: string | null; activeMembers: number }
export interface MemberDetail { id: number; patientId: number; mrdNumber: string; fullName: string; gender: string; relation: Relation; status: 'active' | 'inactive' | 'removed'; joinedOn: string; endedOn: string | null; endReason: string | null }
export interface Renewal { id: number; previousEndDate: string; newStartDate: string; newEndDate: string; feeAmount: number; feeReference: string | null; createdAt: string }
export interface MembershipDetail {
  id: number; membershipNumber: string; schemeId: number; primaryPatientId: number; corporateName: string | null; startDate: string; endDate: string; status: MembershipRow['status'];
  feeAmount: number; feeReference: string | null; notes: string | null; cancelReason: string | null; cancelledAt: string | null; createdAt: string;
  scheme: Scheme; primaryPatient: { id: number; mrdNumber: string; fullName: string; gender: string; dateOfBirth: string | null } | null;
  members: MemberDetail[]; activeMemberCount: number; renewals: Renewal[]; discountUsage: { count: number; total: number }; skippedPatientIds?: number[];
}
export interface MemberRow { id: number; membershipId: number; membershipNumber: string; membershipStatus: string; schemeName: string; kind: Kind; corporateName: string | null; patientId: number; mrdNumber: string; fullName: string; relation: Relation; status: MemberDetail['status']; joinedOn: string; endedOn: string | null; membershipEndDate: string }
export interface BulkRowResult { row: number; patientId: number | null; mrdNumber: string | null; relation: Relation; status: 'added' | 'ok' | 'error'; error: string | null }
export interface BulkResult { membershipId: number; added: number; failed: number; rows: BulkRowResult[] }
export interface DiscountLookup { patientId: number; area: Area; serviceCategoryId: number | null; eligible: boolean; discountPercent: number; ruleSource: 'service_category' | 'area' | 'none'; membership: { id: number; membershipNumber: string; schemeName: string; endDate: string; relation: Relation } | null }
export interface Usage { id: number; membershipNumber: string; schemeName: string; patientName: string; mrdNumber: string; invoiceId: number; invoiceNumber: string; area: Area; serviceCategoryName: string | null; discountPercent: number; grossAmount: number | null; discountAmount: number; appliedOn: string; status: 'recorded' | 'reversed'; reversalReason: string | null }
export interface ActiveReport { asOf: string; rows: Array<{ schemeId: number; schemeCode: string; schemeName: string; kind: Kind; isActive: boolean; memberships: number; members: number; primaryMembers: number; dependants: number }>; totals: { memberships: number; members: number } }
export interface ExpiringReport { from: string; to: string; days: number; rows: Array<{ id: number; membershipNumber: string; schemeName: string; kind: Kind; corporateName: string | null; primaryMrdNumber: string; primaryPatientName: string; endDate: string; activeMembers: number; daysLeft: number }> }
export interface DiscountReport { from: string; to: string; rows: Array<{ schemeId: number; schemeCode: string; schemeName: string; area: Area; usages: number; invoices: number; patients: number; grossAmount: number; discountAmount: number }>; totals: { usages: number; grossAmount: number; discountAmount: number } }

type Params = Record<string, string | number | undefined>;
const clean = (params: Params) => Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
const get = async <T>(url: string, params: Params = {}) => (await api.get<{ data: T }>(url, { params: clean(params) })).data.data;
const post = async <T>(url: string, body: object) => (await api.post<{ data: T }>(url, body)).data.data;
const patch = async <T>(url: string, body: object) => (await api.patch<{ data: T }>(url, body)).data.data;

export const membershipsApi = {
  schemes: (params: Params = {}) => get<Scheme[]>('/memberships/schemes', params),
  createScheme: (body: object) => post<Scheme>('/memberships/schemes', body),
  updateScheme: (id: number, body: object) => patch<Scheme>(`/memberships/schemes/${id}`, body),
  serviceCategories: () => get<ServiceCategoryOption[]>('/memberships/service-categories'),
  list: (params: Params = {}) => get<MembershipRow[]>('/memberships', params),
  get: (id: number) => get<MembershipDetail>(`/memberships/${id}`),
  create: (body: object) => post<MembershipDetail>('/memberships', body),
  update: (id: number, body: object) => patch<MembershipDetail>(`/memberships/${id}`, body),
  addMember: (id: number, body: object) => post<MembershipDetail>(`/memberships/${id}/members`, body),
  bulkMembers: (id: number, body: object) => post<BulkResult>(`/memberships/${id}/members/bulk`, body),
  removeMember: (id: number, memberId: number, reason: string) => post<MembershipDetail>(`/memberships/${id}/members/${memberId}/remove`, { reason }),
  renew: (id: number, body: object) => post<MembershipDetail>(`/memberships/${id}/renew`, body),
  cancel: (id: number, reason: string) => post<MembershipDetail>(`/memberships/${id}/cancel`, { reason }),
  members: (params: Params = {}) => get<MemberRow[]>('/memberships/members', params),
  discount: (params: Params) => get<DiscountLookup>('/memberships/discount', params),
  usages: (params: Params = {}) => get<Usage[]>('/memberships/usages', params),
  reverseUsage: (id: number, reason: string) => post<Usage>(`/memberships/usages/${id}/reverse`, { reason }),
  activeReport: () => get<ActiveReport>('/memberships/reports/active-members'),
  expiringReport: (days: number) => get<ExpiringReport>('/memberships/reports/expiring', { days }),
  discountReport: (params: Params) => get<DiscountReport>('/memberships/reports/discounts', params),
};

/** Extracts per-row bulk upload results from a rejected (422) all-or-nothing upload. */
export function bulkErrorRows(error: unknown): BulkRowResult[] | null {
  const details = (error as { response?: { data?: { details?: { rows?: BulkRowResult[] } } } })?.response?.data?.details;
  return Array.isArray(details?.rows) ? details.rows : null;
}
