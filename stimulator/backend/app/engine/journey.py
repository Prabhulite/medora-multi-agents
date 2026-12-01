"""One patient's journey through the shared hospital world.

Per step: resolve the role to a hired staff member (hiring via the Super Admin, with approval, when nobody
holds the role) -> wait for that person to be free -> walk -> talk -> run HMS operations with that person's own
HMS login -> validate -> hand the patient a document built from the HMS response.
A step PASSES only when every HMS call returned the expected status and every validation passed.
"""
from __future__ import annotations

import asyncio
import logging
from typing import Any

from .. import storage
from ..config import settings
from ..connectors.base import HmsError, HttpExecutor
from ..connectors.medora_adapter import MedoraAdapter, StepFailed, Validator
from ..interpreter.catalog import ROLE_DEFS, STEP_TYPES, SUPER_ADMIN_ID, role_permits
from ..models import ApiCall, Run, StaffRecord, StepResult, WorkflowStep, now_iso
from ..ui.browser import UiError
from ..world import Stopped, World
from . import dialogue

log = logging.getLogger("journey")
WORK_SECONDS = 2.0
MAX_ATTEMPTS = 3
PATIENT_AFTER = {"VISIT_CHECKIN": "waiting", "LAB_SAMPLE": "waiting", "IMAGING_STUDY": "waiting", "PHARMACY_DISPENSE": "waiting",
                 "LAB_ORDER": "waiting", "BILLING_INVOICE": None}
DOCTOR_ROLES = {"doctor", "emergency"}
SCREEN_STEPS = {"OP_REGISTER_CHECKIN"}  # steps agents perform on Medora's real screens (screen mode)


class Journey:
    def __init__(self, run: Run, world: World):
        self.world = world
        self.run = run
        run.scenario = dialogue.complete_profile(run.scenario)
        if settings.ui_mode:  # the front desk sends each complaint to the matching Medora department / specialist
            from ..ui.medora_ui import department_for
            run.context["department"] = department_for(run.scenario.symptoms, run.scenario.age)
        run.patient_agent_id = world.new_patient_id()
        self.patient_id = run.patient_agent_id
        self.patient_name = run.scenario.patient_name
        self.stop_requested = False
        self.task: asyncio.Task | None = None
        self.current_step: str | None = None
        self.sa_token: str | None = None
        self.hire_count = 0
        run.results = [StepResult(step_id=s.id, test_id=f"{run.test_case_id or 'TC'}-{s.id}", title=s.title, agent_id=s.agent_id,
                                  operation=" | ".join(s.operations) or "movement only", expected=s.expected) for s in run.workflow.steps]
        self.http = HttpExecutor(settings.effective_base_url, settings.hms_timeout_s, self._record_call)
        self.adapter = MedoraAdapter(self.http)

    # ------------------------------------------------------------------ status
    @property
    def active(self) -> bool:
        return self.run.status in {"running", "paused"}

    def summary(self) -> dict[str, Any]:
        r = self.run
        return {"run_id": r.id, "scenario_id": r.scenario_id, "patient_id": self.patient_id, "patient_name": self.patient_name,
                "title": r.scenario_title, "status": r.status, "overall": r.overall, "current_step": self.current_step,
                "symptoms": r.scenario.symptoms, "patient_type": r.scenario.patient_type,
                "results": [{"step_id": x.step_id, "title": x.title, "status": x.status, "agent_id": x.agent_id} for x in r.results],
                "documents": [d.model_dump() for d in r.documents], "started_at": r.started_at, "ended_at": r.ended_at,
                "profile": {k: getattr(r.scenario, k) for k in ("age", "gender", "phone", "address", "occupation", "emergency_contact",
                                                                  "allergies", "blood_group", "symptom_duration", "department")},
                "context": {k: r.context.get(k) for k in ("mrd", "patient_id", "token", "doctor_name", "rx_number", "invoice_number")}}

    def check(self) -> None:
        if self.stop_requested:
            raise Stopped()

    async def publish(self) -> None:
        await self.world.broadcast({"type": "journey", "journey": self.summary()})

    async def stop(self) -> None:
        self.stop_requested = True
        self.world.cancel_pending(self.run.id)

    def start(self) -> None:
        self.world.journeys[self.run.id] = self
        self.task = asyncio.create_task(self._main())

    async def _record_call(self, call: ApiCall) -> None:
        self.run.api_calls.append(call)
        result = next((r for r in self.run.results if r.step_id == call.step_id), None)
        if result:
            result.api_call_ids.append(call.id)
            result.api_ms += call.duration_ms
        if call.agent_id:
            self.world.bump(call.agent_id, "api_calls")
        await self.world.broadcast({"type": "api", "call": call.model_dump(), "run_id": self.run.id})
        status = call.status if call.status is not None else "no response"
        await self.world.feed(f"{call.method} {call.endpoint} → {status} ({call.duration_ms:.0f} ms)", "api" if call.ok else "fail",
                              call.agent_id, call.step_id, self.run.id)

    async def step_update(self, result: StepResult) -> None:
        await self.world.broadcast({"type": "step", "result": result.model_dump(), "run_id": self.run.id, "current_step": self.current_step})
        await self.publish()

    # ------------------------------------------------------------------ patient helpers
    @property
    def patient(self):
        return self.world.agents.get(self.patient_id)

    async def patient_to(self, room: str, reason: str, step_id: str | None = None) -> float:
        await self.world.await_background(self.patient_id)
        if not self.patient:
            return 0.0
        if room == "waiting" and self.patient.room == "waiting":
            return 0.0
        d = await self.world.move(self.patient_id, self.world.patient_target(self.patient_id, room), reason, self.check, step_id, self.run.id)
        self.run.context["patient_room"] = self.patient.room
        return d

    async def converse(self, lines: list[tuple[str, str]], staff_id: str | None, step_id: str) -> None:
        for speaker, text in lines:
            who = self.patient_id if speaker == "patient" else staff_id
            if who:
                await self.world.say(who, text, run_id=self.run.id, step_id=step_id, hold=True, check=self.check)

    # ------------------------------------------------------------------ main
    async def _main(self) -> None:
        run, w = self.run, self.world
        run.status, run.started_at = "running", now_iso()
        storage.save_run(run)
        patient = w.add_patient(self.patient_id, self.patient_name, run.scenario.gender, run.id)
        await w.agent_update(patient)
        await self.publish()
        await w.feed(f"🚶 New patient {self.patient_name} ({run.scenario.age}y) arriving — \"{run.scenario.symptoms or run.scenario_title}\"",
                     "system", self.patient_id, run_id=run.id)
        try:
            try:
                await self.adapter.login(*settings.credentials)
                self.sa_token = self.http.token
            except Exception as exc:
                run.error = f"HMS login (Super Admin) failed: {getattr(getattr(exc, 'call', None), 'error', None) or exc}"
                await w.feed(run.error, "fail", SUPER_ADMIN_ID, run_id=run.id)
                for r in run.results:
                    r.status, r.error = "BLOCKED", "Super Admin could not log in to the HMS — no step could run"
                return
            halted_by: str | None = None
            for step in run.workflow.steps:
                result = next(r for r in run.results if r.step_id == step.id)
                if halted_by:
                    result.status, result.error = "BLOCKED", f"Not run: error policy 'stop' halted the journey after {halted_by} failed"
                    await self.step_update(result)
                    continue
                await self._run_step(step, result)
                if result.status == "FAIL" and run.scenario.error_policy == "stop":
                    halted_by = step.id
                    await w.feed(f"Error policy 'stop': halting {self.patient_name}'s journey after {step.id}", "warn", run_id=run.id)
        except Stopped:
            run.status = "stopped"
            for r in run.results:
                if r.status in {"PENDING", "RUNNING"}:
                    r.status, r.error = "SKIPPED", "Journey stopped by you"
            await w.feed(f"Journey of {self.patient_name} stopped", "warn", run_id=run.id)
        except Exception as exc:
            log.exception("Journey crashed")
            run.status, run.error = "error", f"Simulator error: {type(exc).__name__}: {exc}"
            await w.feed(run.error, "fail", run_id=run.id)
        finally:
            await self.http.close()
            self._finish()
            storage.save_run(run)
            await self.publish()
            for a in w.agents.values():
                if a.run_id == run.id and not a.is_patient:
                    a.run_id = None
            asyncio.create_task(self._leave_later())

    async def _leave_later(self) -> None:
        await asyncio.sleep(4)
        if self.patient and self.patient.room != "outside" and self.run.status == "completed":
            try:
                await self.world.move(self.patient_id, self.world.map.spawn, "leaving the hospital")
            except (Stopped, ValueError):
                pass
        await asyncio.sleep(1.5)
        await self.world.remove_patient(self.patient_id)

    def _finish(self) -> None:
        run = self.run
        run.ended_at = now_iso()
        if run.status in {"running", "paused"}:
            run.status = "completed"
        statuses = [r.status for r in run.results]
        passed = statuses.count("PASS")
        bad = statuses.count("FAIL") + statuses.count("BLOCKED")
        if run.status in {"stopped", "error"} and statuses.count("SKIPPED"):
            run.overall = "INCOMPLETE"
        elif bad == 0 and passed > 0:
            run.overall = "PASS"
        elif passed >= max(1, len(statuses) // 2):
            run.overall = "PARTIAL PASS"
        else:
            run.overall = "FAIL"
        if self.patient:
            self.patient.status = "COMPLETED"
        run.agents = [a for a in self.world.agents.values() if not a.is_patient or a.id == self.patient_id]

    # ------------------------------------------------------------------ staff resolution / hiring
    async def get_staff(self, role: str, before_step: str) -> StaffRecord | None:
        ctx, w = self.run.context, self.world
        if role in DOCTOR_ROLES and ctx.get("doctor_agent") in w.staff:
            return w.staff[ctx["doctor_agent"]]
        dept = ctx.get("department") if role in DOCTOR_ROLES else None
        staff = w.least_busy(role, dept)
        if staff is None:
            lock = w.hire_locks.setdefault(f"{role}:{dept or ''}", asyncio.Lock())
            if lock.locked() and self.patient:
                await w.say(self.patient_id, f"(waiting — the hospital is hiring a {ROLE_DEFS[role]['label'].lower()})", run_id=self.run.id)
            async with lock:
                staff = w.least_busy(role, dept) or await self.hire(role, before_step, dept)
        if staff and role in DOCTOR_ROLES:
            ctx["doctor_agent"], ctx["assigned_doctor_hms_id"] = staff.id, staff.hms_doctor_id
        return staff

    async def hire(self, role: str, before_step: str, department: str | None = None) -> StaffRecord | None:
        w, run = self.world, self.run
        self.hire_count += 1
        hid = f"H{self.hire_count:02d}"
        label = ROLE_DEFS[role]["label"] + (f" ({department})" if department else "")
        result = StepResult(step_id=hid, test_id=f"{run.test_case_id or 'TC'}-{hid}", title=f"Hire {label} (Super Admin)", agent_id=SUPER_ADMIN_ID,
                            operation="GET /api/roles | GET /api/departments/active | POST /api/users | POST /api/auth/login",
                            expected=f"{label} account created in HMS and able to log in", status="RUNNING", started_at=now_iso())
        idx = next((i for i, r in enumerate(run.results) if r.step_id == before_step), len(run.results))
        run.results.insert(idx, result)
        self.current_step = hid
        start = w.sim_elapsed
        await self.step_update(result)
        if self.patient and self.patient.room not in {"waiting", "outside"}:
            self.world.background[self.patient_id] = asyncio.create_task(self._safe(self.patient_to("waiting", "waiting while staff is hired")))
        v = Validator()
        record = None
        self.http.token = self.sa_token
        try:
            record = await w.hire(role, run.id, self.adapter, hid, v, self.check, department=department)
            if record is None:
                status, error = "BLOCKED", f"Hiring a {label.lower()} was denied by the approver"
            else:
                status, error = ("PASS", None) if v.all_passed else ("FAIL", "; ".join(f"{c.name}: expected {c.expected}, got {c.actual}" for c in v.checks if not c.passed))
                result.actual = f"{record.name} hired — HMS user {record.hms_username} (id {record.hms_user_id})" + (f", doctor id {record.hms_doctor_id}" if record.hms_doctor_id else "")
        except HmsError as exc:
            status, error = "FAIL", f"{exc.call.method} {exc.call.endpoint} failed — {exc.call.error}"
        except (StepFailed, UiError) as exc:
            status, error = "FAIL", f"On screen: {exc}" if isinstance(exc, UiError) else str(exc)
        result.checks = v.checks
        result.status, result.error, result.ended_at = status, error, now_iso()  # type: ignore[assignment]
        result.duration_ms = round((w.sim_elapsed - start) * 1000)
        result.api_status = self._api_status(hid)
        if status == "FAIL":
            await w.feed(f"Hiring failed: {error}", "fail", SUPER_ADMIN_ID, hid, run.id)
            await w.record_incident(SUPER_ADMIN_ID, f"Hire {label}", error or "failed", run.id)
            await w.say(SUPER_ADMIN_ID, "I couldn't create the account in the HMS — flagging it for you.", run_id=run.id)
            record = record if record and status == "PASS" else None
        self.current_step = None
        await self.step_update(result)
        return record

    # ------------------------------------------------------------------ one step
    async def _run_step(self, step: WorkflowStep, result: StepResult) -> None:
        w, run, ctx = self.world, self.run, self.run.context
        meta = STEP_TYPES[step.type]
        role = step.agent_id.lstrip("@")
        self.current_step = step.id
        result.status, result.started_at = "RUNNING", now_iso()
        start = w.sim_elapsed
        await self.step_update(result)

        missing = [k for k in meta["requires"] if not ctx.get(k)]
        if missing:
            providers = [r for r in run.results if r.step_id in step.depends_on and r.status != "PASS"]
            why = ", ".join(f"{p.step_id} {p.status}" for p in providers) or "no earlier step produced it"
            await w.feed(f"{step.title} BLOCKED — missing {', '.join(missing)} ({why})", "warn", step_id=step.id, run_id=run.id)
            return await self._conclude(result, "BLOCKED", f"Blocked: needs {', '.join(missing)} ({why})", start)

        # ---------------- patient-only steps
        if role == "patient":
            result.agent_id = self.patient_id
            walk = await self.patient_to(step.location, step.title, step.id)
            if step.type == "PATIENT_ARRIVAL":
                await w.say(self.patient_id, f"Hello… I'm here because of {run.scenario.symptoms.lower() or 'a health problem'}.",
                            run_id=run.id, step_id=step.id, hold=True, check=self.check)
            else:
                await self.converse(dialogue.before_step(step.type, run.scenario, ctx, step.params, ""), None, step.id)
            result.walk_ms = round(walk * 1000)
            return await self._execute(step, result, self.patient_id, start)

        # ---------------- resolve the staff member (hire if needed)
        if step.type in {"VISIT_CHECKIN", "OP_REGISTER_CHECKIN"} and any(s.agent_id in ("@doctor", "@emergency") for s in run.workflow.steps):
            doctor = await self.get_staff("doctor", step.id)
            if doctor is None:
                await w.feed("No doctor available — the visit cannot be booked with a doctor", "warn", run_id=run.id)
        staff = await self.get_staff(role, step.id)
        if staff is None:
            return await self._conclude(result, "BLOCKED", f"No {ROLE_DEFS.get(role, {}).get('label', role)} on staff (hiring denied or failed)", start)
        result.agent_id = staff.id
        if not role_permits(staff.role, step.type):
            return await self._conclude(result, "FAIL", f"Permission denied: {staff.role} may not perform {step.type}", start)

        if w.settings["approve_hms_writes"] and any(not op.startswith("GET") for op in step.operations):
            ok = await w.request_approval("hms_write", f"{staff.name}: {step.title} for {self.patient_name}",
                                          {"operations": step.operations, "patient": self.patient_name, "agent": staff.name}, run.id, check=self.check)
            if not ok:
                return await self._conclude(result, "BLOCKED", "HMS write denied by you", start)

        lock = w.locks[staff.id]
        if lock.locked():
            if self.patient:
                self.patient.status = "WAITING"
                await w.agent_update(self.patient)
            await w.feed(f"{self.patient_name} waiting for {staff.name} (busy with another patient)", "info", self.patient_id, step.id, run.id)
            if step.patient_location and self.patient and self.patient.room not in {"waiting", step.patient_location}:
                await self.patient_to("waiting", f"waiting for {staff.name}", step.id)
        async with lock:
            await self._staff_step(step, result, staff, start)
        if result.status == "PASS" and step.type in PATIENT_AFTER and PATIENT_AFTER[step.type]:
            await w.await_background(self.patient_id)
            w.background[self.patient_id] = asyncio.create_task(self._safe(self.patient_to(PATIENT_AFTER[step.type], "asked to wait")))
        w.go_home_later(staff.id)

    async def _staff_step(self, step: WorkflowStep, result: StepResult, staff: StaffRecord, start: float) -> None:
        w, run, ctx = self.world, self.run, self.run.context
        agent = w.agents[staff.id]
        await w.await_background(staff.id)
        agent.current_task, agent.status, agent.run_id = f"{step.title} — {self.patient_name}", "BUSY", run.id
        await w.agent_update(agent)
        await w.feed(f"{staff.name} takes task: {step.title} ({self.patient_name})", "info", staff.id, step.id, run.id)
        w.ai_say(staff.id, f"You are starting: {step.title} for patient {self.patient_name}. Say what you're doing.", run.id)

        # movement that reflects the task
        location = staff.room if step.location == "@doctor" else step.location
        patient_loc = staff.room if step.patient_location == "@doctor" else step.patient_location
        walk = 0.0
        if location == "@patient":
            await w.await_background(self.patient_id)
            if self.patient:
                walk += await w.move(staff.id, w.beside(tuple(self.patient.position), staff.id), f"to {self.patient_name} — {step.title.lower()}",
                                     self.check, step.id, run.id)
        else:
            moves = [w.move(staff.id, w.map.spot(location, "desk"), step.title.lower(), self.check, step.id, run.id)]
            if patient_loc and patient_loc != "outside":
                moves.append(self.patient_to(patient_loc, f"to {staff.name}", step.id))
            walk += max(await asyncio.gather(*moves))
        result.walk_ms = round(walk * 1000)

        # real-life conversation before the HMS work
        await self.converse(dialogue.before_step(step.type, run.scenario, ctx, step.params, staff.name), staff.id, step.id)
        if step.type == "PATIENT_REGISTRATION":
            ctx["told"] = {"name": run.scenario.patient_name, "phone": run.scenario.phone, "address": run.scenario.address}

        await self._execute(step, result, staff.id, start, staff)
        agent.current_task = None
        agent.status = "AVAILABLE"
        await w.agent_update(agent)

    async def _execute(self, step: WorkflowStep, result: StepResult, actor_id: str, start: float, staff: StaffRecord | None = None) -> None:
        w, run, ctx = self.world, self.run, self.run.context
        agent = w.agents.get(actor_id)
        attempts = MAX_ATTEMPTS if run.scenario.error_policy == "retry" else 1
        status, error, summary = "FAIL", None, ""
        for attempt in range(1, attempts + 1):
            result.attempts = attempt
            if agent:
                agent.status = "WORKING"
                await w.agent_update(agent)
            await w.sim_sleep(WORK_SECONDS / 2, self.check)
            v = Validator()
            self.http.extra_headers = {}
            if run.hms_mode == "mock" and step.type in run.scenario.fault_injection:
                writes = any(not op.startswith("GET") for op in step.operations)
                self.http.extra_headers = {"X-Mock-Fault": "WRITES" if writes else "ALL"}
                await w.feed(f"Fault injection active for {step.type} (mock HMS)", "warn", actor_id, step.id, run.id)
            try:
                if settings.ui_mode and staff and step.type in SCREEN_STEPS:
                    self.http.token = self.sa_token  # read-only verification after the screen work
                    summary = await self._screen_step(step, staff, v)
                else:
                    if settings.ui_mode and staff and not result.operation.startswith("API"):
                        result.operation = "API (screen flow not built yet) — " + result.operation
                    self.http.token = await w.ensure_token(staff, self.adapter, step.id) if staff else self.sa_token
                    summary = await self.adapter.execute(step, ctx, run.scenario, v)
                status = "PASS" if v.all_passed else "FAIL"
                error = None if status == "PASS" else "; ".join(f"{c.name}: expected {c.expected}, got {c.actual}" for c in v.checks if not c.passed)
            except HmsError as exc:
                status, error = "FAIL", f"{exc.call.method} {exc.call.endpoint} failed — {exc.call.error}"
                if exc.call.status == 401 and staff:
                    w.tokens.pop(staff.id, None)  # session expired: log in again on retry
            except StepFailed as exc:
                status, error = "FAIL", str(exc)
            except UiError as exc:
                status, error = "FAIL", f"On Medora's screen: {exc}"
            except (KeyError, TypeError, ValueError) as exc:
                status, error = "FAIL", f"Unexpected HMS response shape ({type(exc).__name__}: {exc})"
            finally:
                self.http.extra_headers = {}
            result.checks = v.checks
            await w.sim_sleep(WORK_SECONDS / 2, self.check)
            if status == "PASS" or attempt == attempts:
                break
            await w.feed(f"{step.title} failed ({error}); retrying", "warn", actor_id, step.id, run.id)
        result.actual = summary if status == "PASS" else (summary + " — " if summary else "") + (error or "")
        result.api_status = self._api_status(step.id)
        w.bump(actor_id, "tasks")
        w.bump(actor_id, "passed" if status == "PASS" else "failed")
        if status == "PASS":
            await w.feed(f"✔ {step.title} — {summary}", "pass", actor_id, step.id, run.id)
            await self.converse(dialogue.after_pass(step.type, run.scenario, ctx), actor_id if staff else None, step.id)
            doc_types = ["PATIENT_REGISTRATION", "VISIT_CHECKIN", "NURSING_VITALS"] if step.type == "OP_REGISTER_CHECKIN" else [step.type]
            for doc in [dialogue.build_document(t, run.scenario, ctx, actor_id, agent.name if agent else actor_id, step.id) for t in doc_types]:
                if not doc:
                    continue
                run.documents.append(doc)
                if self.patient:
                    self.patient.doc_count = len(run.documents)
                    await w.agent_update(self.patient)
                await w.broadcast({"type": "document", "run_id": run.id, "patient_id": self.patient_id, "from": actor_id, "document": doc.model_dump()})
                await w.feed(f"📄 {self.patient_name} received: {doc.title}", "pass", self.patient_id, step.id, run.id)
        else:
            await w.feed(f"✘ {step.title} — {error}", "fail", actor_id, step.id, run.id)
            await w.record_incident(actor_id, f"{step.title} — {self.patient_name}", error or "failed", run.id,
                                    capture=bool(settings.ui_mode and staff and step.type in SCREEN_STEPS))
            if staff:
                await w.say(actor_id, "That didn't go through in the system — flagging it for the testers.", run_id=run.id, step_id=step.id)
                w.ai_say(actor_id, f"Your step '{step.title}' FAILED with this recorded error: {error}. Explain briefly.", run.id)
        await self._conclude(result, status, error, start)

    async def _screen_step(self, step: WorkflowStep, staff: StaffRecord, v: Validator) -> str:
        """Run a step on Medora's real screens in this staff member's own browser."""
        from ..ui import medora_ui as ui
        from ..ui.browser import BROWSER
        run, ctx, w = self.run, self.run.context, self.world
        screen = await BROWSER.screen(staff.id)
        if staff.role in DOCTOR_ROLES and settings.hms_doctor_ui_url:
            screen.base_url = settings.hms_doctor_ui_url
        await ui.login(screen, staff.hms_username, staff.hms_password, who=staff.name)
        try:
            if step.type == "OP_REGISTER_CHECKIN":
                doctor = w.staff.get(ctx.get("doctor_agent", ""))
                if not doctor or not doctor.hms_doctor_id:
                    raise StepFailed("No doctor with a Medora doctor record to book the consultation with")
                ctx["doctor_name"], ctx["doctor_id"] = doctor.name, doctor.hms_doctor_id
                vitals = dict(step.params.get("vitals") or {})
                out = await ui.op_register_and_checkin(screen, self.http, v, run.scenario, ctx, vitals, step.id, staff.id, staff.name)
                ctx.update(patient_id=out["patient_id"], mrd=out["mrd"], visit_id=out["visit_id"], token=out["token"], department=out["department"])
                ctx["vitals"] = vitals
                ctx["told"] = {"name": run.scenario.patient_name, "phone": run.scenario.phone, "address": run.scenario.address}
                return (f"On screen: registered UHID {out['mrd']} ({out['department']}) and checked in to {doctor.name} — "
                        f"token {out['token']}")
            raise StepFailed(f"No screen flow for {step.type}")
        finally:
            await screen.set_banner(f"{staff.name} — waiting for the next patient")

    def _api_status(self, step_id: str) -> str:
        calls = [c for c in self.run.api_calls if c.step_id == step_id]
        bad = [c for c in calls if not c.ok]
        if not calls:
            return "no HMS call"
        return f"{len(calls)}/{len(calls)} OK" if not bad else f"{len(calls) - len(bad)}/{len(calls)} OK; " + ", ".join(str(c.status or "ERR") for c in bad)

    async def _safe(self, coro) -> None:
        try:
            await coro
        except (Stopped, ValueError):
            pass

    async def _conclude(self, result: StepResult, status: str, error: str | None, start: float) -> None:
        result.status = status  # type: ignore[assignment]
        result.error = error
        result.ended_at = now_iso()
        result.duration_ms = round((self.world.sim_elapsed - start) * 1000)
        self.current_step = None
        await self.step_update(result)
