import { api } from '../../lib/api';

export type ServicePointKind = 'pharmacy' | 'cashier' | 'lab_collection' | 'radiology' | 'opd_registration' | 'other';
export type TokenStatus = 'waiting' | 'called' | 'serving' | 'completed' | 'skipped' | 'cancelled';
export type TokenPriority = 'normal' | 'priority';

export interface QueueCounter { id: number; servicePointId: number; name: string; isActive: boolean }
export interface ServicePoint {
  id: number; code: string; name: string; kind: ServicePointKind; tokenPrefix: string; isActive: boolean;
  counters: QueueCounter[]; today: { waiting: number; inProgress: number; completed: number; issued: number };
}
export interface QueueToken {
  id: number; servicePointId: number; tokenDate: string; sequenceNo: number; tokenNumber: string; patientId: number | null;
  referenceType: string | null; referenceId: string | null; priority: TokenPriority; status: TokenStatus; counterId: number | null;
  callCount: number; transferredFromTokenId: number | null; notes: string | null; issuedAt: string; calledAt: string | null;
  servingAt: string | null; completedAt: string | null; skippedAt: string | null; cancelledAt: string | null; cancelReason: string | null;
  servicePoint: { id: number; code: string; name: string } | null; counterName: string | null;
  patient: { id: number; mrdNumber: string; name: string } | null;
}
export interface DisplayToken { id: number; tokenNumber: string; priority: TokenPriority; status: TokenStatus; calledAt: string | null; callCount: number; updatedAt: string }
export interface DisplayBoard {
  servicePoint: { id: number; code: string; name: string; kind: ServicePointKind; isActive: boolean };
  nowServing: Array<{ counterId: number; counterName: string; token: DisplayToken | null }>;
  latestCall: (DisplayToken & { counterName: string | null }) | null;
  waiting: DisplayToken[]; waitingCount: number; generatedAt: string;
}
export interface DailyReport {
  from: string; to: string;
  byServicePoint: Array<{ servicePointId: number; code: string; name: string; day: string; issued: number; completed: number; skipped: number; cancelled: number; pending: number; priorityTokens: number; transferredIn: number; avgWaitMinutes: number | null; maxWaitMinutes: number | null; avgServiceMinutes: number | null }>;
  byCounter: Array<{ servicePointId: number; servicePointName: string; counterId: number; counterName: string; day: string; called: number; completed: number; skipped: number; avgServiceMinutes: number | null }>;
}
export type TokenAction = 'recall' | 'start' | 'skip' | 'requeue' | 'complete';

const base = '/queue-tokens';
export const queueTokensApi = {
  async servicePoints(includeInactive = false) { return (await api.get<{ data: ServicePoint[] }>(`${base}/service-points`, { params: includeInactive ? { includeInactive: 'true' } : {} })).data.data; },
  async createServicePoint(input: object) { return (await api.post<{ data: ServicePoint }>(`${base}/service-points`, input)).data.data; },
  async updateServicePoint(id: number, input: object) { return (await api.patch(`${base}/service-points/${id}`, input)).data.data; },
  async addCounter(servicePointId: number, input: object) { return (await api.post<{ data: QueueCounter }>(`${base}/service-points/${servicePointId}/counters`, input)).data.data; },
  async updateCounter(id: number, input: object) { return (await api.patch(`${base}/counters/${id}`, input)).data.data; },
  async tokens(params: { servicePointId?: number; counterId?: number; status?: TokenStatus; date?: string; search?: string }) { return (await api.get<{ data: QueueToken[] }>(`${base}/tokens`, { params })).data.data; },
  async issue(input: object) { return (await api.post<{ data: QueueToken }>(`${base}/tokens`, input)).data.data; },
  async callNext(counterId: number, completeCurrent: boolean) { return (await api.post<{ data: QueueToken | null }>(`${base}/counters/${counterId}/call-next`, { completeCurrent })).data.data; },
  async callToken(id: number, counterId: number) { return (await api.post<{ data: QueueToken }>(`${base}/tokens/${id}/call`, { counterId })).data.data; },
  async action(id: number, action: TokenAction) { return (await api.post<{ data: QueueToken }>(`${base}/tokens/${id}/${action}`)).data.data; },
  async cancel(id: number, reason: string) { return (await api.post<{ data: QueueToken }>(`${base}/tokens/${id}/cancel`, { reason })).data.data; },
  async transfer(id: number, servicePointId: number) { return (await api.post<{ data: { source: QueueToken; token: QueueToken } }>(`${base}/tokens/${id}/transfer`, { servicePointId })).data.data; },
  async display(code: string) { return (await api.get<{ data: DisplayBoard }>(`${base}/display/${encodeURIComponent(code)}`)).data.data; },
  async dailyReport(params: { from: string; to: string; servicePointId?: number }) { return (await api.get<{ data: DailyReport }>(`${base}/reports/daily`, { params })).data.data; },
};
