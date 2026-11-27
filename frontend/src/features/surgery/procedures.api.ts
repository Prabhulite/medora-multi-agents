import { api } from '../../lib/api';

/** One operation on the price list: the five charges the surgery bill fills in. */
export interface SurgeryProcedure { id: number; name: string; surgeonFee: number; anaesthetistFee: number; assistantFee: number; theatreCharge: number; consumablesCharge: number; total: number; notes: string | null; isActive: boolean }
export type ProcedureRates = Pick<SurgeryProcedure, 'surgeonFee' | 'anaesthetistFee' | 'assistantFee' | 'theatreCharge' | 'consumablesCharge'>;

export const proceduresApi = {
  list: async (includeInactive = false) => (await api.get<{ data: SurgeryProcedure[] }>('/surgery/procedures', { params: includeInactive ? { includeInactive: 'true' } : {} })).data.data,
  create: async (v: Partial<SurgeryProcedure> & { name: string }) => (await api.post<{ data: SurgeryProcedure }>('/surgery/procedures', v)).data.data,
  update: async (id: number, v: Partial<SurgeryProcedure>) => (await api.patch<{ data: SurgeryProcedure }>(`/surgery/procedures/${id}`, v)).data.data,
};

/** The operation on the list matching a surgery's procedure text (same name, ignoring case and extra spaces). */
export const matchProcedure = (list: SurgeryProcedure[], procedure: string) => {
  const key = (t: string) => t.toLowerCase().replace(/\s+/g, ' ').trim();
  return list.find((p) => key(p.name) === key(procedure)) ?? null;
};
