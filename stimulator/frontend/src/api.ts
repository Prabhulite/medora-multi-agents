import type { AiSettings, AppConfig, HospitalMapData, Report, Run, RunSummary, Scenario, ScenarioInput, Workflow, WorkflowStep } from './types';

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const data = await res.json();
      detail = typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail ?? data);
    } catch { /* not json */ }
    throw new Error(detail);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

export const api = {
  config: () => request<AppConfig>('GET', '/api/config'),
  map: () => request<HospitalMapData>('GET', '/api/map'),
  interpret: (input: ScenarioInput, mode?: string) => request<Workflow>('POST', '/api/interpret', { input, mode }),
  newStep: (input: ScenarioInput, type: string) => request<WorkflowStep>('POST', '/api/workflow/step', { input, type }),
  validate: (workflow: Workflow) => request<{ problems: string[]; workflow: Workflow }>('POST', '/api/workflow/validate', { workflow }),
  scenarios: () => request<Scenario[]>('GET', '/api/scenarios'),
  scenario: (id: string) => request<Scenario>('GET', `/api/scenarios/${id}`),
  createScenario: (input: ScenarioInput, workflow: Workflow | null) => request<Scenario>('POST', '/api/scenarios', { input, workflow }),
  updateScenario: (id: string, input: ScenarioInput, workflow: Workflow | null) => request<Scenario>('PUT', `/api/scenarios/${id}`, { input, workflow }),
  duplicateScenario: (id: string) => request<Scenario>('POST', `/api/scenarios/${id}/duplicate`),
  deleteScenario: (id: string) => request<void>('DELETE', `/api/scenarios/${id}`),
  startRun: (scenarioId: string) => request<{ id: string }>('POST', '/api/runs', { scenario_id: scenarioId }),
  runs: (scenarioId?: string) => request<RunSummary[]>('GET', `/api/runs${scenarioId ? `?scenario_id=${scenarioId}` : ''}`),
  run: (id: string) => request<Run>('GET', `/api/runs/${id}`),
  control: (id: string, action: 'pause' | 'resume' | 'stop' | 'speed', speed?: number) =>
    request<{ status: string; speed: number }>('POST', `/api/runs/${id}/control`, { action, speed }),
  report: (id: string) => request<Report>('GET', `/api/runs/${id}/report`),
  compare: (a: string, b: string) => request<{ a: Report; b: Report }>('GET', `/api/compare?a=${a}&b=${b}`),
  aiSettings: () => request<AiSettings>('GET', '/api/ai/settings'),
  updateAi: (body: { api_key?: string; clear_key?: boolean; model?: string; narration?: boolean; disabled_agents?: string[] }) =>
    request<AiSettings>('PUT', '/api/ai/settings', body),
  testAi: () => request<{ ok: boolean; reply: string; model: string }>('POST', '/api/ai/test'),
  chat: (agentId: string, message: string, history: { role: string; content: string }[]) =>
    request<{ reply: string }>('POST', `/api/world/agents/${agentId}/chat`, { message, history }),
  command: (agentId: string, text: string) =>
    request<{ ok: boolean; reply: string; action: string; brain: string }>('POST', `/api/world/agents/${agentId}/command`, { text }),
  setAgentKey: (agentId: string, apiKey: string | null) => request<AiSettings>('PUT', `/api/world/agents/${agentId}/key`, { api_key: apiKey }),
  sendPatient: (body: { name: string; reason: string; age: number; mobile: string; address: string; gender: string }) =>
    request<{ run_id: string; patient_id: string; steps: string[] }>('POST', '/api/world/patients', body),
  decide: (id: string, approve: boolean, note = '') => request<unknown>('POST', `/api/world/approvals/${id}`, { approve, note }),
  worldControl: (action: 'pause' | 'resume' | 'speed', speed?: number) => request<unknown>('POST', '/api/world/control', { action, speed }),
  worldSettings: (body: Partial<{ auto_approve_hiring: boolean; approve_hms_writes: boolean }>) => request<unknown>('PUT', '/api/world/settings', body),
  resetWorld: () => request<{ reset: boolean; note: string }>('POST', '/api/world/reset'),
  hire: (role: string) => request<unknown>('POST', '/api/world/hire', { role }),
  stopJourney: (runId: string) => request<unknown>('POST', `/api/world/journeys/${runId}/stop`),
  worldReport: () => request<WorldReport>('GET', '/api/world/report'),
  addExamples: () => request<{ added: number }>('POST', '/api/scenarios/examples'),
  resetMock: () => request<{ reset: boolean }>('POST', '/api/mock/reset'),
};

export interface WorldReport {
  generated_at: string; staff_count: number; hms_mode: string;
  agents: { id: string; name: string; role: string; department: string; status: string; current_task: string | null; brain: string; tasks: number;
    passed: number; failed: number; lines_spoken: number; api_calls: number; walking_s: number; hires: number; last_said: string | null; recent: string[] }[];
  patients: { run_id: string; patient: string; reason: string; status: string; overall: string | null; documents: string[]; steps_passed: number; steps: number }[];
}

export function worldSocket(): WebSocket {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  return new WebSocket(`${proto}://${location.host}/ws/world`);
}
