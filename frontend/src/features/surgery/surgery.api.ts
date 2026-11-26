import { api } from '../../lib/api';

export interface OperatingRoom { id: number; code: string; name: string; isActive: boolean }
export type SurgeryStatus = 'scheduled' | 'in_progress' | 'completed' | 'cancelled';
export interface SurgeryCase {
  id: number; caseNumber: string; patientId: number; patient: { firstName: string; middleName?: string | null; lastName?: string | null; mrdNumber: string };
  surgeonId: number; surgeon: { name: string }; roomId: number; room: OperatingRoom; procedure: string; plannedStart: string; plannedEnd: string;
  status: SurgeryStatus; startedAt: string | null; completedAt: string | null; outcomeNote: string | null; cancelReason: string | null;
  /** From the server: charges are on a bill; advance taken against this case. */
  billed?: boolean; advancePaid?: number;
  anaesthesiaType?: string | null; operativeNotes?: string | null; implants?: string | null;
}
export interface ScheduleSurgeryPayload { patientId: number; surgeonId: number; roomId: number; procedure: string; plannedStart: string; plannedEnd: string }
/** OT record kept with a completed surgery. */
export interface OtNotes { outcomeNote?: string; anaesthesiaType?: string | null; operativeNotes?: string | null; implants?: string | null }
export type SurgeryAction = { action: 'start' } | ({ action: 'complete'; outcomeNote: string } & Omit<OtNotes, 'outcomeNote'>) | { action: 'cancel'; reason: string };
interface Envelope<T> { data: T }
export const surgeryApi = {
  rooms: async () => (await api.get<Envelope<OperatingRoom[]>>('/surgery/rooms')).data.data,
  allRooms: async () => (await api.get<Envelope<OperatingRoom[]>>('/surgery/rooms', { params: { all: '1' } })).data.data,
  addRoom: async (payload: { code: string; name: string }) => (await api.post<Envelope<OperatingRoom>>('/surgery/rooms', payload)).data.data,
  updateRoom: async (id: number, payload: { name?: string; isActive?: boolean }) => (await api.patch<Envelope<OperatingRoom>>(`/surgery/rooms/${id}`, payload)).data.data,
  cases: async () => (await api.get<Envelope<SurgeryCase[]>>('/surgery/cases')).data.data,
  schedule: async (payload: ScheduleSurgeryPayload) => (await api.post<Envelope<SurgeryCase>>('/surgery/cases', payload)).data.data,
  updateNotes: async (id: number, payload: OtNotes) => (await api.patch<Envelope<SurgeryCase>>(`/surgery/cases/${id}/notes`, payload)).data.data,
  action: async (id: number, payload: SurgeryAction) => (await api.patch<Envelope<SurgeryCase>>(`/surgery/cases/${id}/action`, payload)).data.data,
};
