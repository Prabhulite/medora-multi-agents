import { api } from '../../lib/api';
import type { Letterhead } from '../../lib/hospital';
import type { ApiResponse } from '../../types';

export type Vitals = {
  chiefComplaint: string | null;
  bpSystolic: number | null; bpDiastolic: number | null; pulseRate: number | null; temperatureF: number | null;
  spo2: number | null; respiratoryRate: number | null; weightKg: number | null; heightCm: number | null; bloodSugarMgDl: number | null;
  recordedAt?: string | null;
};
export type VitalsInput = Partial<Omit<Vitals, 'recordedAt'>>;

export type QueueState = 'waiting' | 'with_doctor' | 'seen' | 'checked_out' | 'cancelled';

export type QueueVisit = {
  id: number; visitNumber: string; opNumber: string | null; tokenNumber: number | null;
  patientId: number; patientName: string; patientMrdNumber: string | null; patientMobile: string | null;
  patientAgeYears: number | null; patientGender: string | null;
  doctorId: number | null; doctorName: string | null; departmentName: string | null;
  natureOfVisit: string | null; purposeOfVisit: string | null; checkedInAt: string; checkedInByName: string | null;
  consultationStartedAt: string | null; consultationCompletedAt: string | null; status: string; queueState: QueueState;
  vitals: Vitals; prescriptions?: Array<{ id: number; rxNumber: string }>;
};

export type DoctorQueue = {
  date: string;
  doctor: { id: number; name: string; qualification: string | null } | null;
  needsDoctor?: boolean;
  summary: { total: number; waiting: number; withDoctor: number; seen: number };
  rows: QueueVisit[];
};

export type Medicine = { id: number; medicineCode: string; genericName: string; brandName: string; form: string; strength: string | null; unit: string | null; isActive: boolean };

/** A catalog medicine (medicationId) or one typed by the doctor that the hospital doesn't stock (medicineName, patient buys outside). */
export type RxItemInput = { medicationId: number | null; medicineName?: string | null; dosage: string; frequency: string; durationDays: number; quantity: number; route: string; instructions: string | null };

export type CreateRxInput = {
  patientId: number; visitId: number | null; chiefComplaint: string | null; diagnosis: string; examinationNotes: string | null;
  investigations: string | null; advice: string | null; followUpDate: string | null; completeConsultation: boolean; items: RxItemInput[];
  labTestIds?: number[]; radiologyStudies?: Array<{ modalityId: number; studyName: string }>; orderPriority?: 'routine' | 'urgent' | 'stat';
  /** Why the doctor goes ahead despite a serious safety alert (needed only then). */
  safetyOverrideReason?: string | null;
};
export type OrderCatalog = {
  labTests: Array<{ id: number; code: string; name: string; category: string | null; price: number }>;
  modalities: Array<{ id: number; code: string; name: string; category: string | null; price: number }>;
};
export type CreatedOrders = { laboratory: string[]; radiology: string[]; failed: string[] };

export type RxDetail = {
  id: number; rxNumber: string; status: 'active' | 'cancelled'; createdAt: string; printCount: number;
  chiefComplaint: string | null; diagnosis: string; examinationNotes: string | null; investigations: string | null; advice: string | null; followUpDate: string | null;
  writtenBy: string | null;
  patient: { id: number; uhid: string; name: string; gender: string; ageYears: number | null; dateOfBirth: string | null; mobile: string | null; bloodGroup: string | null; address: string | null; allergies: Array<{ allergen: string; reaction: string | null; severity: string | null }> };
  doctor: { id: number; name: string; qualification: string | null; registrationNumber: string | null; department: string | null; specialization: string | null } | null;
  visit: { id: number; opNumber: string | null; visitNumber: string; tokenNumber: number | null; visitAt: string; department: string | null; vitals: Omit<Vitals, 'chiefComplaint' | 'recordedAt'> } | null;
  items: Array<{ id: number; medicationId: number | null; medicineName: string; genericName: string | null; form: string | null; strength: string | null; dosage: string | null; frequency: string | null; durationDays: number | null; quantity: number | null; route: string; instructions: string | null; status: string }>;
  hospital: Letterhead;
};

export type RecentRx = { id: number; rxNumber: string; status: 'active' | 'cancelled'; createdAt: string; diagnosis: string; patientId: number; uhid: string; patientName: string; doctorName: string | null; medicineCount: number };

export type RxSummary = {
  id: number; rxNumber: string; status: 'active' | 'cancelled'; createdAt: string; visitId: number | null; diagnosis: string; chiefComplaint: string | null;
  advice: string | null; investigations: string | null; followUpDate: string | null; doctorName: string | null;
  items: Array<{ medicationId: number | null; medicineName: string; dosage: string | null; frequency: string | null; durationDays: number | null; quantity: number | null; route: string; instructions: string | null }>;
};

let medicineCache: Promise<Medicine[]> | null = null;

export const opConsultApi = {
  doctorQueue: async (params: { date?: string; doctorId?: number }) => (await api.get<ApiResponse<DoctorQueue>>('/visits/doctor-queue', { params })).data.data,
  visit: async (id: number) => (await api.get<ApiResponse<QueueVisit>>(`/visits/${id}`)).data.data,
  startConsultation: async (id: number) => (await api.post<ApiResponse<QueueVisit>>(`/visits/${id}/start-consultation`)).data.data,
  completeConsultation: async (id: number) => (await api.post<ApiResponse<QueueVisit>>(`/visits/${id}/complete-consultation`)).data.data,
  saveVitals: async (id: number, vitals: VitalsInput) => (await api.patch<ApiResponse<QueueVisit>>(`/visits/${id}/vitals`, vitals)).data.data,
  /** The catalog rarely changes during a session; load it once and reuse it for every patient. */
  medicines: () => {
    medicineCache ??= api.get<ApiResponse<Medicine[]>>('/pharmacy/medications').then((r) => r.data.data.filter((m) => m.isActive)).catch((err) => { medicineCache = null; throw err; });
    return medicineCache;
  },
  safetyCheck: async (patientId: number, items: Array<Pick<RxItemInput, 'medicationId' | 'medicineName' | 'dosage' | 'frequency'>>) => (await api.post<ApiResponse<SafetyReview>>('/op-prescriptions/safety-check', { patientId, items })).data.data,
  createRx: async (input: CreateRxInput) => (await api.post<ApiResponse<RxDetail & { orders?: CreatedOrders }>>('/op-prescriptions', input)).data.data,
  orderCatalog: async () => (await api.get<ApiResponse<OrderCatalog>>('/op-prescriptions/order-catalog')).data.data,
  rx: async (id: number) => (await api.get<ApiResponse<RxDetail>>(`/op-prescriptions/${id}`)).data.data,
  markPrinted: async (id: number) => (await api.post<ApiResponse<RxDetail>>(`/op-prescriptions/${id}/print`)).data.data,
  cancelRx: async (id: number, reason: string) => (await api.post<ApiResponse<RxDetail>>(`/op-prescriptions/${id}/cancel`, { reason })).data.data,
  recentRx: async () => (await api.get<ApiResponse<RecentRx[]>>('/op-prescriptions/recent')).data.data,
  patientRx: async (patientId: number) => (await api.get<ApiResponse<RxSummary[]>>('/op-prescriptions', { params: { patientId } })).data.data,
};

/** Prescribing-safety review (see backend clinical/services/drug-safety.ts). */
export type SafetyAlert = {
  severity: 'major' | 'moderate' | 'info';
  kind: 'interaction' | 'duplicate' | 'dose' | 'frequency' | 'age' | 'pregnancy' | 'allergy';
  title: string; advice: string; medicines: string[]; refs: string[];
};
export type SafetyReview = { alerts: SafetyAlert[]; overrideRequired: boolean; currentMedicines: string[]; uncheckedMedicines: string[] };
