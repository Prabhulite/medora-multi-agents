// Mirrors backend/app/models.py

export type StepStatus = 'PENDING' | 'RUNNING' | 'PASS' | 'FAIL' | 'SKIPPED' | 'BLOCKED';
export type AgentStatus = 'AVAILABLE' | 'BUSY' | 'WALKING' | 'WORKING' | 'WAITING' | 'COMPLETED' | 'ERROR' | 'OFFLINE';
export type Tile = [number, number];

export interface ScenarioInput {
  title: string;
  test_case_id: string;
  patient_name: string;
  age: number;
  gender: 'male' | 'female' | 'transgender' | 'other';
  existing_patient_id: string;
  patient_type: 'OPD' | 'IPD' | 'Emergency';
  arrival_type: 'Walk-in' | 'Scheduled appointment' | 'Emergency simulation' | 'Referral';
  symptoms: string;
  description: string;
  severity: 'Low' | 'Moderate' | 'High' | 'Critical';
  department: string;
  appointment_status: 'None' | 'Booked' | 'Checked-in';
  expected_workflow: string;
  special_instructions: string;
  expected_outcomes: string;
  error_policy: 'stop' | 'continue' | 'retry';
  fault_injection: string[];
}

export interface WorkflowStep {
  id: string;
  type: string;
  title: string;
  agent_id: string;
  location: string;
  patient_location: string | null;
  depends_on: string[];
  operations: string[];
  expected: string;
  validations: string[];
  params: Record<string, unknown>;
  completion: string;
}

export interface Workflow { steps: WorkflowStep[]; interpreter: string; notes: string[] }

export interface Scenario {
  id: string;
  input: ScenarioInput;
  workflow: Workflow | null;
  created_at: string;
  updated_at: string;
  run_count?: number;
  last_run?: RunSummary | null;
}

export interface ApiCall {
  id: string; step_id: string | null; agent_id: string | null; method: string; endpoint: string; requested_at: string;
  request_payload: unknown; status: number | null; response_payload: unknown; duration_ms: number; expected_status: number[];
  ok: boolean; error: string | null;
}

export interface Check { name: string; expected: string; actual: string; passed: boolean }

export interface StepResult {
  step_id: string; test_id: string; status: StepStatus; agent_id: string; operation: string; expected: string; actual: string;
  api_status: string; checks: Check[]; api_call_ids: string[]; started_at: string | null; ended_at: string | null;
  duration_ms: number; walk_ms: number; api_ms: number; attempts: number; error: string | null;
}

export interface FeedEntry { at: string; sim_clock: string; kind: string; agent_id: string | null; step_id: string | null; message: string }

export interface AgentState {
  id: string; name: string; role: string; department: string; color: string; home: Tile; position: Tile; room: string | null;
  status: AgentStatus; current_task: string | null; task_queue: string[]; destination: Tile | null; permissions: string[];
  history: string[]; is_patient: boolean; gender: string; brain: 'human' | 'ai'; last_said: string | null; run_id: string | null;
  doc_count: number; stats: Record<string, number>;
}

export interface Run {
  id: string; scenario_id: string; scenario_title: string; test_case_id: string; scenario: ScenarioInput; workflow: Workflow;
  hms_mode: string; hms_target: string; status: 'pending' | 'running' | 'paused' | 'stopped' | 'completed' | 'error'; speed: number;
  started_at: string | null; ended_at: string | null; results: StepResult[]; api_calls: ApiCall[]; feed: FeedEntry[];
  agents: AgentState[]; context: Record<string, unknown>; overall: string | null; error: string | null;
  patient_agent_id: string; documents: HmsDocument[]; conversation: ConversationLine[];
}

export interface RunSummary {
  id: string; scenario_id: string; scenario_title: string; test_case_id: string; status: string; overall: string | null;
  started_at: string | null; ended_at: string | null; hms_mode: string; counts: Record<string, number>; api_calls: number;
}

export interface CatalogEntry { title: string; role: string; operations: string[]; requires: string[]; provides: string[] }

export interface AiSettings {
  configured: boolean; key_hint: string; key_source: 'settings' | 'environment' | null; model: string; models: string[];
  narration: boolean; disabled_agents: string[]; agent_keys: Record<string, string>;
}

export interface AppConfig {
  ai: AiSettings;
  hms_mode: string; hms_target: string; target_problem: string | null; interpreter: string; claude_available: boolean;
  claude_model: string; catalog: Record<string, CatalogEntry>; staff: StaffRecord[];
  roles: Record<string, { label: string; color: string; stations: string[]; permissions: string[] }>;
  ui_mode: boolean; hms_ui_url: string; hms_doctor_ui_url: string;
}

export interface Room {
  id: string; name: string; x0: number; y0: number; x1: number; y1: number; color: string; doors: Tile[];
  spots: Record<string, Tile>; seats?: Tile[]; beds?: Tile[]; furniture: { kind: string; x: number; y: number; w: number; h: number }[];
}
export interface HospitalMapData {
  tileSize: number; cols: number; rows: number; corridor: { x0: number; y0: number; x1: number; y1: number };
  outside: { x0: number; y0: number; x1: number; y1: number }; spawn: Tile; rooms: Room[];
}

export interface Report {
  run_id: string; scenario_name: string; test_case_id: string; patient_id: number | null; uhid: string | null; hms_mode: string;
  hms_target: string; interpreter: string; start_time: string | null; end_time: string | null; total_duration_s: number | null;
  total_steps: number; passed: number; failed: number; skipped: number; blocked: number; api_operations: number;
  api_errors: { step_id: string; method: string; endpoint: string; status: number | null; error: string }[];
  slowest_api_calls: { endpoint: string; duration_ms: number; status: number | null }[];
  agent_performance: { agent_id: string; name: string; steps: number; passed: number; failed: number; blocked: number; walk_ms: number; api_ms: number; total_ms: number }[];
  bottlenecks: { step_id: string; title: string; duration_ms: number; walk_ms: number; api_ms: number; reason: string }[];
  overall: string; run_status: string; error: string | null; expected_outcomes: string;
  patient_name: string; documents: HmsDocument[]; conversation: ConversationLine[];
  steps: { test_id: string; step_id: string; title: string; agent: string; operation: string; expected: string; actual: string;
    api_status: string; status: StepStatus; duration_ms: number; error: string | null; checks: Check[] }[];
}

export interface HmsDocument {
  id: string; type: string; title: string; icon: string; issued_by: string; issued_by_name: string; issued_at: string;
  step_id: string | null; hms_ref: string; fields: Record<string, string>; lines: string[];
}
export interface ConversationLine { at: string; sim_clock: string; speaker_id: string; speaker_name: string; text: string; step_id: string | null; ai: boolean }
export interface StaffRecord {
  id: string; name: string; role: string; room: string; color: string; gender: string; permissions: string[]; hms_user_id: number | null;
  hms_username: string; hms_doctor_id: number | null; department: string; hired_at: string; hired_for: string;
}
export interface Approval {
  id: string; kind: 'hire' | 'hms_write' | 'command'; title: string; details: Record<string, unknown>; requested_by: string;
  requested_at: string; status: 'pending' | 'approved' | 'denied'; decided_at: string | null; run_id: string | null; note: string;
}
export interface JourneySummary {
  run_id: string; scenario_id: string; patient_id: string; patient_name: string; title: string; status: Run['status']; overall: string | null;
  current_step: string | null; symptoms: string; patient_type: string; results: { step_id: string; title: string; status: StepStatus; agent_id: string }[];
  documents: HmsDocument[]; started_at: string | null; ended_at: string | null;
  profile: Record<string, string | number>; context: Record<string, string | number | null>;
}
export interface WorldSettings { auto_approve_hiring: boolean; approve_hms_writes: boolean }
export interface WorldState {
  agents: AgentState[]; staff: StaffRecord[]; approvals: Approval[]; feed: FeedEntry[]; journeys: JourneySummary[];
  settings: WorldSettings; speed: number; paused: boolean; hms_mode: string; hms_target: string;
  ui_mode: boolean; hms_ui_url: string; incidents: Incident[];
}

export type ServerMessage =
  | ({ type: 'world' } & WorldState)
  | { type: 'feed'; entry: FeedEntry; run_id: string | null }
  | { type: 'agent'; agent: AgentState }
  | { type: 'remove'; agent_id: string }
  | { type: 'move'; agent_id: string; path: Tile[]; duration_ms: number; step_id: string | null }
  | { type: 'step'; result: StepResult; run_id: string; current_step: string | null }
  | { type: 'api'; call: ApiCall; run_id: string | null }
  | { type: 'speech'; agent_id: string; text: string; ai: boolean }
  | { type: 'journey'; journey: JourneySummary }
  | { type: 'approval'; approval: Approval }
  | { type: 'document'; run_id: string; patient_id: string; from: string; document: HmsDocument }
  | { type: 'staff'; staff: StaffRecord }
  | { type: 'time'; speed: number; paused: boolean }
  | { type: 'settings'; settings: WorldSettings }
  | { type: 'screen'; agent_id: string; data: string; url: string; banner: string; ts: number }
  | { type: 'incident'; incident: Incident };

export interface ScreenFrame { data: string; url: string; banner: string; ts: number }
export interface Incident {
  id: string; at: string; sim_clock: string; agent_id: string; agent_name: string; step: string; error: string;
  run_id: string | null; patient: string | null; url: string; image: string | null;
}
