import { api } from '../../lib/api';

export interface Vaccine { id: number; code: string; name: string; isActive: boolean; price: number | null }
export interface Immunization { id: number; patientId: number; mrdNumber: string; firstName: string; lastName: string | null; vaccineId: number; vaccineName: string; doseNumber: number; administeredOn: string; nextDueOn: string | null; lotNumber: string | null; remarks: string | null;
  /** The bill made with it (null = not billed). */
  invoiceId?: number | null; invoiceNumber?: string | null; billTotal?: number | null; billPaid?: number | null; billBalance?: number | null }
export const vaccinationApi = {
  async catalog() { return (await api.get<{ data: Vaccine[] }>('/vaccination/vaccines')).data.data; },
  async records() { return (await api.get<{ data: Immunization[] }>('/vaccination/records')).data.data; },
  async patientRecords(patientId: number) { return (await api.get<{ data: Immunization[] }>(`/vaccination/patients/${patientId}/records`)).data.data; },
  async report(params: { from?: string; to?: string; vaccineId?: number }) { return (await api.get<{ data: Immunization[] }>('/vaccination/report', { params })).data.data; },
  async addVaccine(input: { code: string; name: string; price?: number | null }) { return (await api.post('/vaccination/vaccines', input)).data; },
  async updateVaccine(id: number, input: { name?: string; price?: number | null; isActive?: boolean }) { return (await api.patch(`/vaccination/vaccines/${id}`, input)).data; },
  /** Several vaccines for one patient at one visit; all saved or none. */
  async addRecords(input: { patientId: number; administeredOn: string; remarks?: string | null; items: Array<{ vaccineId: number; doseNumber: number; nextDueOn?: string | null; lotNumber?: string | null }> }) {
    return (await api.post<{ data: Array<{ id: number; vaccineId: number; vaccineName: string; doseNumber: number; price: number | null }> }>('/vaccination/records/batch', input)).data.data;
  },
  async addRecord(input: { patientId: number; vaccineId: number; doseNumber: number; administeredOn: string; nextDueOn?: string; lotNumber?: string; remarks?: string }) { return (await api.post('/vaccination/records', input)).data; },
};
