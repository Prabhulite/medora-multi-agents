"""Pydantic models shared by the API, interpreter, engine and storage."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal
from uuid import uuid4

from pydantic import BaseModel, Field


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def new_id(prefix: str) -> str:
    return f"{prefix}-{uuid4().hex[:10]}"


PatientType = Literal["OPD", "IPD", "Emergency"]
ArrivalType = Literal["Walk-in", "Scheduled appointment", "Emergency simulation", "Referral"]
Severity = Literal["Low", "Moderate", "High", "Critical"]
ErrorPolicy = Literal["stop", "continue", "retry"]
StepStatus = Literal["PENDING", "RUNNING", "PASS", "FAIL", "SKIPPED", "BLOCKED"]
AgentStatus = Literal["AVAILABLE", "BUSY", "WALKING", "WORKING", "WAITING", "COMPLETED", "ERROR", "OFFLINE"]


class ScenarioInput(BaseModel):
    """Everything the tester types into the scenario form."""
    title: str = "Untitled scenario"
    test_case_id: str = ""
    patient_name: str = "Test Patient"
    age: int = Field(30, ge=0, le=150)
    gender: Literal["male", "female", "transgender", "other"] = "male"
    existing_patient_id: str = ""  # an existing SYNTHETIC record to reuse (HMS id or UHID)
    patient_type: PatientType = "OPD"
    arrival_type: ArrivalType = "Walk-in"
    symptoms: str = ""
    description: str = ""  # natural-language scenario
    severity: Severity = "Moderate"
    department: str = "General Medicine"
    appointment_status: Literal["None", "Booked", "Checked-in"] = "None"
    expected_workflow: str = ""
    special_instructions: str = ""
    expected_outcomes: str = ""
    error_policy: ErrorPolicy = "continue"
    # Mock-only: step types whose HMS call should be forced to fail, to test failure handling.
    fault_injection: list[str] = Field(default_factory=list)
    # Real-life patient profile (synthetic). Staff ask for these at the desk; blanks are filled with synthetic values.
    phone: str = ""
    address: str = ""
    occupation: str = ""
    emergency_contact: str = ""
    allergies: str = ""
    blood_group: str = ""
    symptom_duration: str = ""


class WorkflowStep(BaseModel):
    id: str
    type: str
    title: str
    agent_id: str
    location: str  # room id, or "@patient" to walk to wherever the patient is
    patient_location: str | None = None  # where the patient must be for this step (None = stays)
    depends_on: list[str] = Field(default_factory=list)
    operations: list[str] = Field(default_factory=list)  # human-readable planned HMS calls
    expected: str = ""
    validations: list[str] = Field(default_factory=list)
    params: dict[str, Any] = Field(default_factory=dict)
    completion: str = ""


class Workflow(BaseModel):
    steps: list[WorkflowStep] = Field(default_factory=list)
    interpreter: str = "rules"  # rules | claude
    notes: list[str] = Field(default_factory=list)


class Scenario(BaseModel):
    id: str = Field(default_factory=lambda: new_id("SC"))
    input: ScenarioInput
    workflow: Workflow | None = None
    created_at: str = Field(default_factory=now_iso)
    updated_at: str = Field(default_factory=now_iso)


class ApiCall(BaseModel):
    id: str = Field(default_factory=lambda: new_id("API"))
    step_id: str | None = None
    agent_id: str | None = None
    method: str
    endpoint: str
    requested_at: str
    request_payload: Any = None  # masked
    status: int | None = None  # None = no response (network error)
    response_payload: Any = None  # masked, truncated
    duration_ms: float = 0
    expected_status: list[int] = Field(default_factory=list)
    ok: bool = False
    error: str | None = None


class Check(BaseModel):
    name: str
    expected: str
    actual: str
    passed: bool


class StepResult(BaseModel):
    step_id: str
    test_id: str
    title: str = ""
    status: StepStatus = "PENDING"
    agent_id: str = ""
    operation: str = ""
    expected: str = ""
    actual: str = ""
    api_status: str = ""
    checks: list[Check] = Field(default_factory=list)
    api_call_ids: list[str] = Field(default_factory=list)
    started_at: str | None = None
    ended_at: str | None = None
    duration_ms: float = 0
    walk_ms: float = 0
    api_ms: float = 0
    attempts: int = 0
    error: str | None = None


class FeedEntry(BaseModel):
    at: str = Field(default_factory=now_iso)
    sim_clock: str = ""
    kind: Literal["info", "move", "api", "pass", "fail", "warn", "system", "speech"] = "info"
    agent_id: str | None = None
    step_id: str | None = None
    message: str


class AgentState(BaseModel):
    id: str
    name: str
    role: str
    department: str
    color: str
    home: tuple[int, int]
    position: tuple[int, int]
    room: str | None = None
    status: AgentStatus = "AVAILABLE"
    current_task: str | None = None
    task_queue: list[str] = Field(default_factory=list)
    destination: tuple[int, int] | None = None
    permissions: list[str] = Field(default_factory=list)  # step types this agent may execute
    history: list[str] = Field(default_factory=list)
    is_patient: bool = False
    gender: str = "female"
    brain: Literal["human", "ai"] = "human"
    last_said: str | None = None
    run_id: str | None = None          # patients: their journey; staff: patient currently being served
    doc_count: int = 0
    stats: dict[str, float] = Field(default_factory=dict)  # tasks, passed, failed, lines, api_calls, walk_s, work_s


class Document(BaseModel):
    """A paper the patient receives — built only from data the HMS actually returned."""
    id: str = Field(default_factory=lambda: new_id("DOC"))
    type: str
    title: str
    icon: str = "📄"
    issued_by: str = ""
    issued_by_name: str = ""
    issued_at: str = Field(default_factory=now_iso)
    step_id: str | None = None
    hms_ref: str = ""
    fields: dict[str, str] = Field(default_factory=dict)
    lines: list[str] = Field(default_factory=list)


class ConversationLine(BaseModel):
    at: str = Field(default_factory=now_iso)
    sim_clock: str = ""
    speaker_id: str
    speaker_name: str
    text: str
    step_id: str | None = None
    ai: bool = False


class StaffRecord(BaseModel):
    """A hired staff member (persisted). HMS credentials stay server-side and are never sent to the browser."""
    id: str
    name: str
    role: str
    room: str
    color: str
    gender: str = "female"
    permissions: list[str] = Field(default_factory=list)
    hms_user_id: int | None = None
    hms_username: str = ""
    hms_password: str = ""
    hms_doctor_id: int | None = None
    department: str = ""
    hired_at: str = Field(default_factory=now_iso)
    hired_for: str = ""
    hms_target: str = ""  # which HMS this account exists in (mock vs a real Medora)

    def public(self) -> dict[str, Any]:
        return self.model_dump(exclude={"hms_password"})


class Approval(BaseModel):
    id: str = Field(default_factory=lambda: new_id("APR"))
    kind: Literal["hire", "hms_write", "command"]
    title: str
    details: dict[str, Any] = Field(default_factory=dict)
    requested_by: str = "SA001"
    requested_at: str = Field(default_factory=now_iso)
    status: Literal["pending", "approved", "denied"] = "pending"
    decided_at: str | None = None
    run_id: str | None = None
    note: str = ""


class Run(BaseModel):
    id: str = Field(default_factory=lambda: new_id("RUN"))
    scenario_id: str
    scenario_title: str = ""
    test_case_id: str = ""
    scenario: ScenarioInput
    workflow: Workflow
    hms_mode: str = "mock"
    hms_target: str = ""
    status: Literal["pending", "running", "paused", "stopped", "completed", "error"] = "pending"
    speed: float = 1.0
    started_at: str | None = None
    ended_at: str | None = None
    results: list[StepResult] = Field(default_factory=list)
    api_calls: list[ApiCall] = Field(default_factory=list)
    feed: list[FeedEntry] = Field(default_factory=list)
    agents: list[AgentState] = Field(default_factory=list)
    context: dict[str, Any] = Field(default_factory=dict)
    overall: Literal["PASS", "FAIL", "PARTIAL PASS", "INCOMPLETE"] | None = None
    error: str | None = None
    patient_agent_id: str = "P001"
    documents: list[Document] = Field(default_factory=list)
    conversation: list[ConversationLine] = Field(default_factory=list)
