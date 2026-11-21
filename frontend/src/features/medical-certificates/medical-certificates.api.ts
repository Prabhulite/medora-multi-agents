import { api } from '../../lib/api';

export const CERTIFICATE_TYPES = ['sick_leave', 'fitness', 'medical_report', 'referral_letter', 'death', 'birth_notification', 'other'] as const;
export type CertificateType = (typeof CERTIFICATE_TYPES)[number];
export const CERTIFICATE_TYPE_LABELS: Record<CertificateType, string> = {
  sick_leave: 'Sick leave', fitness: 'Fitness', medical_report: 'Medical report', referral_letter: 'Referral letter',
  death: 'Death certificate', birth_notification: 'Birth notification', other: 'Other',
};

export interface CertificateTemplate { id: number; code: string; name: string; certificateType: CertificateType; description: string | null; body: string; isActive: boolean; updatedAt: string }
export interface Placeholder { key: string; token: string; description: string }
export interface CertificateDoctor { id: number; doctorCode: string; name: string; qualification: string; registrationNumber: string; accountUserId: number | null }
export interface Letterhead { hospitalName: string; address: string | null; city?: string | null; state?: string | null; pincode?: string | null; contactNumber: string | null; email: string | null; website?: string | null; registrationNumber?: string | null; logoData: string | null }
export interface Certificate {
  id: number; certificateNumber: string; certificateType: CertificateType; title: string;
  patientId: number; patient: { id: number; mrdNumber: string; name: string; gender: string } | null;
  doctorId: number; doctor: { id: number; doctorCode: string; name: string; qualification: string; registrationNumber: string } | null;
  encounterId: number | null; admissionId: number | null; templateId: number;
  issueDate: string; fromDate: string | null; toDate: string | null; days: number | null; diagnosis: string | null; remarks: string | null;
  renderedHtml?: string; status: 'issued' | 'revoked'; revokeReason: string | null; revokedAt: string | null; revokedByName: string | null;
  printCount: number; lastPrintedAt: string | null; issuedByName: string | null; createdAt: string;
}
export interface Preview { renderedHtml: string; title: string; certificateType: CertificateType; issueDate: string; fromDate: string | null; toDate: string | null; days: number | null; diagnosis: string | null }
export interface CertificateFilters { search?: string; status?: string; certificateType?: string; patientId?: number; from?: string; to?: string }
export interface IssuePayload { templateId: number; patientId?: number | null; doctorId?: number | null; encounterId?: number | null; admissionId?: number | null; fromDate?: string | null; toDate?: string | null; diagnosis?: string | null; remarks?: string | null }

const BASE = '/medical-certificates';
const clean = (filters: CertificateFilters) => Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined && v !== ''));

export const medicalCertificatesApi = {
  async templates(active?: boolean) { return (await api.get<{ data: CertificateTemplate[] }>(`${BASE}/templates`, { params: active === undefined ? {} : { active: String(active) } })).data.data; },
  async createTemplate(input: object) { return (await api.post<{ data: CertificateTemplate }>(`${BASE}/templates`, input)).data.data; },
  async updateTemplate(id: number, input: object) { return (await api.patch<{ data: CertificateTemplate }>(`${BASE}/templates/${id}`, input)).data.data; },
  async placeholders() { return (await api.get<{ data: Placeholder[] }>(`${BASE}/placeholders`)).data.data; },
  async doctors() { return (await api.get<{ data: CertificateDoctor[] }>(`${BASE}/doctors`)).data.data; },
  async letterhead() { return (await api.get<{ data: Letterhead | null }>(`${BASE}/letterhead`)).data.data; },
  async preview(input: IssuePayload) { return (await api.post<{ data: Preview }>(`${BASE}/preview`, input)).data.data; },
  async list(filters: CertificateFilters) { return (await api.get<{ data: Certificate[] }>(BASE, { params: clean(filters) })).data.data; },
  async get(id: number) { return (await api.get<{ data: Certificate }>(`${BASE}/${id}`)).data.data; },
  async issue(input: IssuePayload) { return (await api.post<{ data: Certificate }>(BASE, input)).data.data; },
  async print(id: number) { return (await api.post<{ data: Certificate }>(`${BASE}/${id}/print`)).data.data; },
  async revoke(id: number, reason: string) { return (await api.post<{ data: Certificate }>(`${BASE}/${id}/revoke`, { reason })).data.data; },
};
