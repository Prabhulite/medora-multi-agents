"""Simulator API: the live hospital world (WebSocket + REST), patients, approvals, staff, scenarios and reports."""
from __future__ import annotations

import asyncio
import json
import logging
import re
from contextlib import asynccontextmanager
from typing import Any, Literal

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import storage
from .ai import brain
from .config import ROOT_DIR, settings
from .connectors.base import HmsError, HttpExecutor
from .connectors.medora_adapter import MedoraAdapter, StepFailed, Validator
from .engine import commands
from .engine.journey import Journey
from .hospital_map import get_map
from .interpreter import interpret, interpret_rules, recompute_dependencies, validate_workflow
from .interpreter.catalog import ROLE_DEFS, STEP_TYPES, SUPER_ADMIN_ID
from .mock_hms.app import mount as mount_mock, store as mock_store
from .models import ApiCall, Run, Scenario, ScenarioInput, Workflow, now_iso
from .reports import build_report, render_html, world_report, render_world_html
from .world import WORLD

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

EXAMPLES = [
    ScenarioInput(title="Walk-in fever with lab test", test_case_id="TC-OPD-001", patient_name="Ravi Kumar", age=45, gender="male",
                  symptoms="Fever and headache for 2 days", phone="9876501234", address="12, MG Road, Chennai",
                  description=("The receptionist registers the patient as a walk-in. The nurse records vital signs. The doctor consults the "
                               "patient and requests a laboratory test. The laboratory technician processes the test and updates the results. "
                               "The doctor reviews the results and writes a prescription. The pharmacy dispenses it. Billing generates the "
                               "invoice, the patient pays and leaves the hospital."),
                  expected_outcomes="Registered with UHID; CBC resulted and verified; prescription dispensed; invoice paid."),
    ScenarioInput(title="Admission for observation and discharge", test_case_id="TC-IPD-001", patient_name="Lakshmi Iyer", age=62, gender="female",
                  patient_type="IPD", symptoms="Dehydration with vomiting", severity="High", phone="9876505678", address="4, Lake View Road, Kochi",
                  description=("The receptionist registers the patient. The nurse records vital signs. The doctor consults the patient and admits "
                               "her to the ward. The ward nurse assigns a bed and records observations. The doctor prescribes ORS and ondansetron, "
                               "the pharmacy dispenses them, then the patient is discharged, billing generates the invoice and the patient pays and leaves."),
                  expected_outcomes="Bed assigned; observation saved; discharge recorded; invoice paid."),
    ScenarioInput(title="Emergency chest pain triage", test_case_id="TC-ER-001", patient_name="Arjun Das", age=55, gender="male",
                  patient_type="Emergency", arrival_type="Emergency simulation", severity="Critical", symptoms="Chest pain, sweating",
                  phone="9876509012", address="88, Temple Street, Madurai",
                  description=("The patient arrives in an emergency. Reception registers him, the emergency doctor triages him, records consultation "
                               "notes and orders a CBC and an X-ray. The lab processes the test and the doctor reviews the results. Billing "
                               "generates the invoice and the patient leaves."),
                  expected_outcomes="Red triage case created; CBC and X-ray ordered; invoice generated."),
]


def seed_examples() -> None:
    if storage.list_scenarios():
        return
    for example in EXAMPLES:
        storage.save_scenario(Scenario(input=example, workflow=interpret_rules(example)))


@asynccontextmanager
async def lifespan(_app: FastAPI):
    storage.init_db()
    seed_examples()
    WORLD.load()
    from .ui.browser import BROWSER
    BROWSER.sink = WORLD.push_screen
    BROWSER.speed = lambda: WORLD.speed
    if settings.ui_mode and not settings.target_problem():
        asyncio.create_task(WORLD.warm_all_screens())  # every computer shows Medora signed in from the start
    problem = settings.target_problem()
    logging.getLogger("sim").info("HMS mode=%s target=%s %s", settings.hms_mode, settings.effective_base_url, f"PROBLEM: {problem}" if problem else "")
    yield
    for j in list(WORLD.journeys.values()):
        await j.stop()
    await BROWSER.close()


app = FastAPI(title="Hospital Simulator", version="2.0.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_methods=["*"], allow_headers=["*"])
mount_mock(app)  # the mock HMS is always available at /mock-hms; it is only *used* when HMS_MODE=mock


# ------------------------------------------------------------------ meta
@app.get("/api/config")
def config() -> dict[str, Any]:
    from .interpreter.llm import claude_available
    return {"ai": brain.public_view(), "hms_mode": settings.hms_mode, "hms_target": settings.effective_base_url,
            "target_problem": settings.target_problem(), "interpreter": settings.ai_interpreter, "claude_available": claude_available(),
            "ui_mode": settings.ui_mode, "hms_ui_url": settings.hms_ui_url, "hms_doctor_ui_url": settings.hms_doctor_ui_url,
            "claude_model": brain.load()["model"],
            "catalog": {k: {"title": v["title"], "role": v["role"], "operations": v["operations"], "requires": v["requires"], "provides": v["provides"]}
                        for k, v in STEP_TYPES.items()},
            "roles": {k: {"label": v["label"], "color": v["color"], "stations": v["stations"], "permissions": v["permissions"]} for k, v in ROLE_DEFS.items()},
            "staff": [s.public() for s in WORLD.staff.values()]}


@app.get("/api/map")
def hospital_map() -> dict:
    return get_map().data


# ------------------------------------------------------------------ the live world
def _start_journey(scenario: Scenario) -> Journey:
    problem = settings.target_problem()
    if problem:
        raise HTTPException(400, f"Refusing to start: {problem}")
    if not scenario.workflow or not scenario.workflow.steps:
        raise HTTPException(400, "Interpret and save the workflow before sending this patient")
    problems = validate_workflow(scenario.workflow)
    if problems:
        raise HTTPException(400, "Workflow has problems: " + "; ".join(problems))
    run = Run(scenario_id=scenario.id, scenario_title=scenario.input.title, test_case_id=scenario.input.test_case_id, scenario=scenario.input,
              workflow=scenario.workflow, hms_mode=settings.hms_mode, hms_target=settings.effective_base_url)
    journey = Journey(run, WORLD)
    journey.start()
    return journey


EMERGENCY_WORDS = r"chest pain|accident|unconscious|bleeding|breathless|can't breathe|cannot breathe|stroke|seizure|collapse|burn"
LAB_WORDS = r"fever|infection|weak|tired|fatigue|sugar|diabet|vomit|diarrh|jaundice|urine|cough|cold|body ache|pain"
IMAGING_WORDS = r"fall|fell|injur|fracture|sprain|accident|chest"


def quick_description(reason: str, emergency: bool) -> str:
    """Standard hospital flow for a walk-in; the doctor decides tests/imaging from the reason (approved rules)."""
    r = reason.lower()
    tests = bool(re.search(LAB_WORDS, r))
    xray = bool(re.search(IMAGING_WORDS, r))
    orders = " and orders a laboratory test" if tests else ""
    orders += " and an X-ray" if xray else ""
    review = " The laboratory technician processes the test and the doctor reviews the results." if tests else ""
    if emergency:
        return (f"The patient arrives in an emergency. Reception registers the patient, the emergency doctor triages and consults the "
                f"patient{orders}.{review} The doctor prescribes medicines, the pharmacy dispenses them, billing generates the invoice, "
                f"the patient pays and leaves.")
    return (f"The receptionist registers the patient. The nurse records vital signs. The doctor consults the patient{orders}.{review} "
            f"The doctor writes a prescription, the pharmacy dispenses it, billing generates the invoice, the patient pays and leaves the hospital.")


class SendPatientBody(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    reason: str = Field(min_length=2, max_length=500)
    age: int = Field(ge=0, le=150)
    mobile: str = Field(min_length=8, max_length=20, pattern=r"^[0-9+\-\s()]+$")
    address: str = Field(min_length=3, max_length=300)
    gender: Literal["male", "female", "other"] = "male"


@app.post("/api/world/patients", status_code=201)
async def send_patient(body: SendPatientBody) -> dict[str, Any]:
    """Send a patient into the hospital with just name, reason, age, mobile and address. The hospital does the rest."""
    emergency = bool(re.search(EMERGENCY_WORDS, body.reason.lower()))
    inp = ScenarioInput(title=f"{body.name} — {body.reason[:60]}", patient_name=body.name.strip(), age=body.age, gender=body.gender,
                        symptoms=body.reason.strip(), phone=body.mobile.strip(), address=body.address.strip(),
                        patient_type="Emergency" if emergency else "OPD", arrival_type="Emergency simulation" if emergency else "Walk-in",
                        severity="High" if emergency else "Moderate", description=quick_description(body.reason, emergency),
                        error_policy="continue")
    scenario = storage.save_scenario(Scenario(input=inp, workflow=interpret_rules(inp)))
    journey = _start_journey(scenario)
    return {"run_id": journey.run.id, "patient_id": journey.patient_id, "steps": [s.title for s in scenario.workflow.steps]}  # type: ignore[union-attr]


@app.get("/api/world")
def world_state() -> dict[str, Any]:
    return WORLD.snapshot()


class WorldControl(BaseModel):
    action: Literal["pause", "resume", "speed"]
    speed: float | None = None


@app.post("/api/world/control")
async def world_control(body: WorldControl) -> dict[str, Any]:
    if body.action == "pause":
        await WORLD.pause()
    elif body.action == "resume":
        await WORLD.resume()
    elif body.speed:
        await WORLD.set_speed(body.speed)
    return {"speed": WORLD.speed, "paused": not WORLD.resume_event.is_set()}


class WorldSettings(BaseModel):
    auto_approve_hiring: bool | None = None
    approve_hms_writes: bool | None = None


@app.put("/api/world/settings")
async def world_settings(body: WorldSettings) -> dict[str, Any]:
    for k, v in body.model_dump(exclude_none=True).items():
        WORLD.settings[k] = v
    await WORLD.broadcast({"type": "settings", "settings": WORLD.settings})
    return WORLD.settings


class Decision(BaseModel):
    approve: bool
    note: str = ""


@app.post("/api/world/approvals/{approval_id}")
async def decide(approval_id: str, body: Decision) -> dict[str, Any]:
    try:
        return (await WORLD.decide(approval_id, body.approve, body.note)).model_dump()
    except KeyError:
        raise HTTPException(404, "Approval not found")


@app.post("/api/world/reset")
async def reset_world() -> dict[str, Any]:
    """Start from scratch: only the Super Admin remains. In mock mode the mock HMS is wiped too."""
    from .ui.browser import BROWSER
    for aid in list(BROWSER.screens):
        await BROWSER.drop(aid)
    WORLD.screens.clear()
    WORLD.incidents.clear()
    await WORLD.reset()
    if settings.ui_mode:
        asyncio.create_task(WORLD.warm_all_screens())
    if settings.hms_mode == "mock":
        mock_store.reset()
    return {"reset": True, "note": "Mock HMS wiped." if settings.hms_mode == "mock" else
            "Simulator staff cleared. Accounts already created in your Medora were NOT deleted."}


def _start_admin_hire(role: str) -> None:
    async def go() -> None:
        async def record(call: ApiCall) -> None:
            WORLD.admin_calls.append(call)
            WORLD.bump(SUPER_ADMIN_ID, "api_calls")
            await WORLD.broadcast({"type": "api", "call": call.model_dump(), "run_id": None})
            await WORLD.feed(f"{call.method} {call.endpoint} → {call.status or 'no response'} ({call.duration_ms:.0f} ms)",
                             "api" if call.ok else "fail", SUPER_ADMIN_ID)
        http = HttpExecutor(settings.effective_base_url, settings.hms_timeout_s, record)
        adapter = MedoraAdapter(http)
        v = Validator()
        try:
            await adapter.login(*settings.credentials)
            async with WORLD.hire_locks.setdefault(role, asyncio.Lock()):
                staff = await WORLD.hire(role, None, adapter, "ADMIN", v, pre_approved=True)
            failed = [c for c in v.checks if not c.passed]
            if failed:
                await WORLD.feed("Hiring checks failed: " + "; ".join(f"{c.name}: expected {c.expected}, got {c.actual}" for c in failed), "fail", SUPER_ADMIN_ID)
            elif staff:
                await WORLD.feed(f"✔ Hire verified: {staff.name}", "pass", SUPER_ADMIN_ID)
        except (HmsError, StepFailed, RuntimeError) as exc:
            msg = f"{exc.call.method} {exc.call.endpoint} — {exc.call.error}" if isinstance(exc, HmsError) else str(exc)
            await WORLD.feed(f"✘ Hiring failed: {msg}", "fail", SUPER_ADMIN_ID)
            await WORLD.say(SUPER_ADMIN_ID, "The HMS rejected the new account — check the activity log.")
        finally:
            await http.close()
    asyncio.create_task(go())


class HireBody(BaseModel):
    role: str


@app.post("/api/world/hire", status_code=202)
async def hire(body: HireBody) -> dict[str, Any]:
    if body.role not in ROLE_DEFS:
        raise HTTPException(422, f"Role must be one of {list(ROLE_DEFS)}")
    problem = settings.target_problem()
    if problem:
        raise HTTPException(400, problem)
    _start_admin_hire(body.role)
    return {"started": True}


class CommandBody(BaseModel):
    text: str = Field(min_length=1, max_length=500)


@app.post("/api/world/agents/{agent_id}/command")
async def command(agent_id: str, body: CommandBody) -> dict[str, Any]:
    if agent_id not in WORLD.agents:
        raise HTTPException(404, "Agent not in the hospital")
    try:
        return await commands.run_command(WORLD, agent_id, body.text, _start_admin_hire)
    except Exception as exc:  # AI brain failures are reported, not hidden
        raise HTTPException(502, f"Command failed: {brain.friendly_error(exc)}")


class ChatBody(BaseModel):
    message: str
    history: list[dict[str, str]] = []


@app.post("/api/world/agents/{agent_id}/chat")
async def chat(agent_id: str, body: ChatBody) -> dict[str, Any]:
    if agent_id not in WORLD.agents:
        raise HTTPException(404, "Agent not in the hospital")
    if not brain.agent_enabled(agent_id):
        raise HTTPException(400, "This agent has a human brain. Give it an API key (or connect a shared key) to chat freely — "
                                 "or use Commands.")
    agent = WORLD.agents[agent_id]
    journey = WORLD.journeys.get(agent.run_id or "")
    try:
        reply = await brain.chat(WORLD.profile(agent_id), journey.run if journey else None, body.history, body.message[:2000])
    except Exception as exc:
        raise HTTPException(502, brain.friendly_error(exc))
    await WORLD.say(agent_id, reply[:160], ai=True, run_id=agent.run_id)
    return {"reply": reply}


class AgentKeyBody(BaseModel):
    api_key: str | None = None


@app.put("/api/world/agents/{agent_id}/key")
async def set_agent_key(agent_id: str, body: AgentKeyBody) -> dict[str, Any]:
    """Give one agent its own Claude API key (verified first), or remove it (null)."""
    if body.api_key:
        try:
            await brain.test_key(body.api_key.strip(), brain.load()["model"])
        except Exception as exc:
            raise HTTPException(400, f"Key not saved: {brain.friendly_error(exc)}")
    brain.set_agent_key(agent_id, body.api_key.strip() if body.api_key else None)
    if agent_id in WORLD.agents:
        await WORLD.agent_update(WORLD.agents[agent_id])
    return brain.public_view()


@app.post("/api/world/journeys/{run_id}/stop")
async def stop_journey(run_id: str) -> dict[str, Any]:
    j = WORLD.journeys.get(run_id)
    if not j or not j.active:
        raise HTTPException(409, "Journey is not active")
    await j.stop()
    return {"stopping": True}


@app.get("/api/world/report")
def activity_report() -> dict[str, Any]:
    return world_report(WORLD)


@app.get("/api/world/report.html")
def activity_report_html() -> HTMLResponse:
    return HTMLResponse(render_world_html(WORLD), headers={"Content-Disposition": 'attachment; filename="hospital-activity-report.html"'})


@app.websocket("/ws/world")
async def world_stream(ws: WebSocket) -> None:
    await ws.accept()
    queue: asyncio.Queue = asyncio.Queue(maxsize=10000)
    WORLD.subscribers.add(queue)
    try:
        await ws.send_json(WORLD.snapshot())
        for agent_id, frame in list(WORLD.screens.items()):
            await ws.send_json({"type": "screen", "agent_id": agent_id, **frame})
        while True:
            await ws.send_json(await queue.get())
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        WORLD.subscribers.discard(queue)


# ------------------------------------------------------------------ AI settings (shared key)
class AiSettingsBody(BaseModel):
    api_key: str | None = None
    clear_key: bool = False
    model: str | None = None
    narration: bool | None = None
    disabled_agents: list[str] | None = None


@app.get("/api/ai/settings")
def ai_settings() -> dict[str, Any]:
    return brain.public_view()


@app.put("/api/ai/settings")
async def update_ai_settings(body: AiSettingsBody) -> dict[str, Any]:
    s = brain.load()
    if body.model is not None:
        if body.model not in brain.MODELS:
            raise HTTPException(422, f"Model must be one of {brain.MODELS}")
        s["model"] = body.model
    if body.clear_key:
        s["api_key"] = ""
    elif body.api_key:
        key = body.api_key.strip()
        try:
            await brain.test_key(key, s["model"])
        except Exception as exc:
            raise HTTPException(400, f"Key not saved: {brain.friendly_error(exc)}")
        s["api_key"] = key
    if body.narration is not None:
        s["narration"] = body.narration
    if body.disabled_agents is not None:
        s["disabled_agents"] = body.disabled_agents
    brain.save(s)
    for a in WORLD.agents.values():
        await WORLD.agent_update(a)
    return brain.public_view()


@app.post("/api/ai/test")
async def test_ai() -> dict[str, Any]:
    if not brain.api_key():
        raise HTTPException(400, "No shared API key connected")
    try:
        reply = await brain.test_key(brain.api_key(), brain.load()["model"])
    except Exception as exc:
        raise HTTPException(400, brain.friendly_error(exc))
    return {"ok": True, "reply": reply, "model": brain.load()["model"]}


# ------------------------------------------------------------------ interpreter & scenarios
class InterpretBody(BaseModel):
    input: ScenarioInput
    mode: Literal["auto", "rules", "claude"] | None = None


@app.post("/api/interpret")
async def interpret_scenario(body: InterpretBody) -> Workflow:
    return await asyncio.to_thread(interpret, body.input, body.mode)


class NewStepBody(BaseModel):
    input: ScenarioInput
    type: str


@app.post("/api/workflow/step")
def new_step(body: NewStepBody) -> dict[str, Any]:
    from .interpreter import build_workflow
    from .interpreter.rules import build_params
    if body.type not in STEP_TYPES:
        raise HTTPException(422, f"Unknown step type {body.type}")
    return build_workflow(body.input, [body.type], build_params(body.input), "manual", []).steps[0].model_dump()


class WorkflowBody(BaseModel):
    workflow: Workflow


@app.post("/api/workflow/validate")
def validate(body: WorkflowBody) -> dict[str, Any]:
    wf = body.workflow
    recompute_dependencies(wf.steps)
    return {"problems": validate_workflow(wf), "workflow": wf}


class ScenarioBody(BaseModel):
    input: ScenarioInput
    workflow: Workflow | None = None


def _live_summaries(scenario_id: str | None = None) -> list[dict]:
    runs = storage.list_runs(scenario_id)
    for r in runs:
        if r["id"] in WORLD.journeys:
            r["status"] = WORLD.journeys[r["id"]].run.status
    return runs


@app.get("/api/scenarios")
def list_scenarios() -> list[dict[str, Any]]:
    runs = _live_summaries()
    out = []
    for s in storage.list_scenarios():
        mine = [r for r in runs if r["scenario_id"] == s.id]
        out.append({**s.model_dump(), "run_count": len(mine), "last_run": mine[0] if mine else None})
    return out


@app.post("/api/scenarios/examples", status_code=201)
def add_examples() -> dict[str, int]:
    for example in EXAMPLES:
        storage.save_scenario(Scenario(input=example, workflow=interpret_rules(example)))
    return {"added": len(EXAMPLES)}


@app.post("/api/scenarios", status_code=201)
def create_scenario(body: ScenarioBody) -> Scenario:
    return storage.save_scenario(Scenario(input=body.input, workflow=body.workflow))


@app.get("/api/scenarios/{sid}")
def get_scenario(sid: str) -> Scenario:
    s = storage.get_scenario(sid)
    if not s:
        raise HTTPException(404, "Scenario not found")
    return s


@app.put("/api/scenarios/{sid}")
def update_scenario(sid: str, body: ScenarioBody) -> Scenario:
    s = get_scenario(sid)
    s.input, s.workflow, s.updated_at = body.input, body.workflow, now_iso()
    if s.workflow:
        recompute_dependencies(s.workflow.steps)
    return storage.save_scenario(s)


@app.post("/api/scenarios/{sid}/duplicate", status_code=201)
def duplicate_scenario(sid: str) -> Scenario:
    s = get_scenario(sid)
    return storage.save_scenario(Scenario(input=s.input.model_copy(update={"title": f"{s.input.title} (copy)"}), workflow=s.workflow))


@app.delete("/api/scenarios/{sid}", status_code=204)
def delete_scenario(sid: str) -> Response:
    if any(j.run.scenario_id == sid and j.active for j in WORLD.journeys.values()):
        raise HTTPException(409, "That patient is still in the hospital — stop the journey first")
    if not storage.delete_scenario(sid):
        raise HTTPException(404, "Scenario not found")
    return Response(status_code=204)


# ------------------------------------------------------------------ runs (journeys) & reports
class StartBody(BaseModel):
    scenario_id: str


@app.post("/api/runs", status_code=201)
async def start_run(body: StartBody) -> dict[str, Any]:
    journey = _start_journey(get_scenario(body.scenario_id))
    return {"id": journey.run.id, "patient_id": journey.patient_id}


@app.get("/api/runs")
def list_runs(scenario_id: str | None = None) -> list[dict]:
    return _live_summaries(scenario_id)


def _load_run(rid: str) -> Run:
    if rid in WORLD.journeys:
        return WORLD.journeys[rid].run
    run = storage.get_run(rid)
    if not run:
        raise HTTPException(404, "Run not found")
    return run


@app.get("/api/runs/{rid}")
def get_run(rid: str) -> Run:
    return _load_run(rid)


class ControlBody(BaseModel):
    action: Literal["pause", "resume", "stop", "speed"]
    speed: float | None = None


@app.post("/api/runs/{rid}/control")
async def control(rid: str, body: ControlBody) -> dict[str, Any]:
    """Kept for compatibility: stop acts on this journey; pause/resume/speed act on the whole hospital."""
    j = WORLD.journeys.get(rid)
    if not j or not j.active:
        raise HTTPException(409, "Run is not active")
    if body.action == "stop":
        await j.stop()
    elif body.action == "pause":
        await WORLD.pause()
    elif body.action == "resume":
        await WORLD.resume()
    elif body.speed:
        await WORLD.set_speed(body.speed)
    return {"status": j.run.status, "speed": WORLD.speed}


@app.get("/api/runs/{rid}/report")
def report(rid: str) -> dict[str, Any]:
    return build_report(_load_run(rid))


@app.get("/api/runs/{rid}/report.html")
def report_html(rid: str) -> HTMLResponse:
    return HTMLResponse(render_html(_load_run(rid)), headers={"Content-Disposition": f'attachment; filename="test-report-{rid}.html"'})


@app.get("/api/runs/{rid}/export.json")
def export_json(rid: str) -> JSONResponse:
    run = _load_run(rid)
    return JSONResponse(json.loads(run.model_dump_json()), headers={"Content-Disposition": f'attachment; filename="run-{rid}.json"'})


@app.get("/api/compare")
def compare(a: str, b: str) -> dict[str, Any]:
    return {"a": build_report(_load_run(a)), "b": build_report(_load_run(b))}


@app.post("/api/mock/reset")
def reset_mock() -> dict[str, Any]:
    if settings.hms_mode != "mock":
        raise HTTPException(400, "Only the mock HMS can be reset")
    mock_store.reset()
    return {"reset": True}


DIST = ROOT_DIR / "frontend" / "dist"
if DIST.exists():
    app.mount("/", StaticFiles(directory=DIST, html=True), name="frontend")
