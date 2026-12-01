"""The persistent virtual hospital shared by every patient journey.

- Starts with only the Super Admin. Staff are hired into the HMS (with the tester's approval) when needed.
- Each staff member is exclusive: one patient at a time (asyncio lock); other patients wait in the waiting area.
- Owns simulated time (pause/speed), movement, speech bubbles, approvals and the activity feed.
"""
from __future__ import annotations

import asyncio
import logging
import random
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any, Awaitable, Callable

from . import storage
from .ai import brain
from .config import settings
from .hospital_map import HospitalMap, Tile, get_map
from .interpreter.catalog import ROLE_DEFS, SUPER_ADMIN, SUPER_ADMIN_ID
from .models import AgentState, Approval, ConversationLine, FeedEntry, StaffRecord, now_iso

if TYPE_CHECKING:
    from .engine.journey import Journey

log = logging.getLogger("world")
WALK_TILES_PER_SEC = 4.0
TICK = 0.05
LINE_SECONDS = 1.7  # how long a spoken line holds the scene (at 1x)


class Stopped(Exception):
    pass


class World:
    def __init__(self) -> None:
        self.map: HospitalMap = get_map()
        self.agents: dict[str, AgentState] = {}
        self.staff: dict[str, StaffRecord] = {}
        self.tokens: dict[str, str] = {}
        self.locks: dict[str, asyncio.Lock] = {}
        self.hire_locks: dict[str, asyncio.Lock] = {}
        self.approvals: list[Approval] = []
        self._decisions: dict[str, asyncio.Future] = {}
        self.feed_log: list[FeedEntry] = []
        self.admin_calls: list[Any] = []
        self.subscribers: set[asyncio.Queue] = set()
        self.speed = 1.0
        self.resume_event = asyncio.Event()
        self.resume_event.set()
        self.journeys: dict[str, "Journey"] = {}
        self.background: dict[str, asyncio.Task] = {}
        self.ai_tasks: list[asyncio.Task] = []
        self.settings = {"auto_approve_hiring": False, "approve_hms_writes": False}
        self.sim_elapsed = 0.0
        self.wall_start = datetime.now()
        self.patient_seq = 0
        self.loaded = False
        self.screens: dict[str, dict[str, Any]] = {}  # latest live Medora screen per agent (screen mode)
        self.incidents: list[dict[str, Any]] = []     # errors agents hit, with a freeze-frame of their screen

    # ------------------------------------------------------------------ setup / persistence
    def load(self) -> None:
        self.agents.clear()
        # only staff whose accounts exist in the HMS we're connected to (mock-mode hires have no login in a real Medora)
        target = settings.effective_base_url
        self.staff = {s.id: s for s in storage.list_staff() if (s.hms_target or "http://127.0.0.1:8100/mock-hms").rstrip("/") == target.rstrip("/")
                      or (settings.hms_mode == "mock" and not s.hms_target)}
        sa_home = self.map.spot(SUPER_ADMIN["room"], "desk")
        self.agents[SUPER_ADMIN_ID] = AgentState(id=SUPER_ADMIN_ID, name="Super Admin", role="superadmin", department="Admin Office",
                                                 color=SUPER_ADMIN["color"], home=sa_home, position=sa_home, room="admin", gender="male",
                                                 permissions=["HIRE_STAFF"])
        for s in self.staff.values():
            self._spawn_staff_agent(s, at_station=True)
        self.patient_seq = storage.max_patient_seq()
        self.refresh_brains()
        self.loaded = True

    def _spawn_staff_agent(self, s: StaffRecord, at_station: bool) -> AgentState:
        home = self.map.spot(s.room, "desk")
        pos = home if at_station else self.map.spawn
        agent = AgentState(id=s.id, name=s.name, role=s.role, department=self.map.rooms[s.room]["name"], color=s.color, home=home,
                           position=pos, room=s.room if at_station else "outside", gender=s.gender, permissions=list(s.permissions))
        self.agents[s.id] = agent
        self.locks.setdefault(s.id, asyncio.Lock())
        return agent

    def refresh_brains(self) -> None:
        for a in self.agents.values():
            a.brain = "ai" if brain.agent_enabled(a.id) else "human"

    # ------------------------------------------------------------------ events
    async def broadcast(self, message: dict[str, Any]) -> None:
        for q in list(self.subscribers):
            try:
                q.put_nowait(message)
            except asyncio.QueueFull:
                pass

    def snapshot(self) -> dict[str, Any]:
        self.refresh_brains()
        return {"type": "world", "agents": [a.model_dump() for a in self.agents.values()],
                "staff": [s.public() for s in self.staff.values()],
                "approvals": [a.model_dump() for a in self.approvals[-50:]],
                "feed": [f.model_dump() for f in self.feed_log[-300:]],
                "journeys": [j.summary() for j in self.journeys.values()],
                "settings": self.settings, "speed": self.speed, "paused": not self.resume_event.is_set(),
                "hms_mode": settings.hms_mode, "hms_target": settings.effective_base_url,
                "ui_mode": settings.ui_mode, "hms_ui_url": settings.hms_ui_url, "incidents": self.incidents[-20:]}

    def sim_clock(self) -> str:
        return (self.wall_start + timedelta(seconds=self.sim_elapsed)).strftime("%H:%M:%S")

    async def feed(self, message: str, kind: str = "info", agent_id: str | None = None, step_id: str | None = None,
                   run_id: str | None = None) -> FeedEntry:
        entry = FeedEntry(sim_clock=self.sim_clock(), kind=kind, agent_id=agent_id, step_id=step_id, message=message)  # type: ignore[arg-type]
        self.feed_log.append(entry)
        if len(self.feed_log) > 2000:
            del self.feed_log[:500]
        if agent_id in self.agents:
            hist = self.agents[agent_id].history
            hist.append(f"{entry.sim_clock} {message}")
            if len(hist) > 200:
                del hist[:50]
        if run_id and run_id in self.journeys:
            self.journeys[run_id].run.feed.append(entry)
        await self.broadcast({"type": "feed", "entry": entry.model_dump(), "run_id": run_id})
        return entry

    async def agent_update(self, agent: AgentState) -> None:
        agent.brain = "ai" if brain.agent_enabled(agent.id) else "human"
        await self.broadcast({"type": "agent", "agent": agent.model_dump()})

    def bump(self, agent_id: str, key: str, amount: float = 1) -> None:
        a = self.agents.get(agent_id)
        if a:
            a.stats[key] = round(a.stats.get(key, 0) + amount, 2)

    async def say(self, agent_id: str, text: str, ai: bool = False, run_id: str | None = None, step_id: str | None = None,
                  hold: bool = False, check: Callable[[], None] | None = None) -> None:
        agent = self.agents.get(agent_id)
        if not agent or not text:
            return
        agent.last_said = text
        self.bump(agent_id, "lines")
        await self.broadcast({"type": "speech", "agent_id": agent_id, "text": text, "ai": ai})
        await self.feed(f"💬 {agent.name}: {text}" + (" (AI)" if ai else ""), "speech", agent_id, step_id, run_id)
        if run_id and run_id in self.journeys:
            self.journeys[run_id].run.conversation.append(ConversationLine(
                sim_clock=self.sim_clock(), speaker_id=agent_id, speaker_name=agent.name, text=text, step_id=step_id, ai=ai))
        if hold:
            await self.sim_sleep(LINE_SECONDS + min(2.0, len(text) / 60), check)

    def ai_say(self, agent_id: str, situation: str, run_id: str | None = None) -> None:
        """In-character AI line in the background (only for agents with an AI brain and narration on)."""
        if not (brain.load()["narration"] and brain.agent_enabled(agent_id)):
            return

        async def go() -> None:
            journey = self.journeys.get(run_id or "")
            line = await brain.narrate(self.profile(agent_id), journey.run if journey else None, situation)
            if line:
                await self.say(agent_id, line, ai=True, run_id=run_id)
        self.ai_tasks = [t for t in self.ai_tasks if not t.done()]
        self.ai_tasks.append(asyncio.create_task(go()))

    def profile(self, agent_id: str) -> dict[str, Any]:
        a = self.agents.get(agent_id)
        if a is None:
            return {"id": agent_id, "name": agent_id, "role": "unknown", "department": "—", "permissions": "none"}
        if a.is_patient:
            j = self.journeys.get(a.run_id or "")
            s = j.run.scenario if j else None
            life = (f"age {s.age}, {s.gender}, {s.occupation}, lives at {s.address}, phone {s.phone}, problem: {s.symptoms} "
                    f"({s.symptom_duration}), allergies: {s.allergies}") if s else ""
            return {"id": a.id, "name": a.name, "role": f"patient (synthetic test persona; {life})", "department": "visiting the hospital",
                    "permissions": "none"}
        return {"id": a.id, "name": a.name, "role": a.role, "department": a.department, "permissions": ", ".join(a.permissions)}

    # ------------------------------------------------------------------ time
    async def sim_sleep(self, seconds: float, check: Callable[[], None] | None = None) -> None:
        remaining = seconds
        while remaining > 0:
            if check:
                check()
            if not self.resume_event.is_set():
                await self.resume_event.wait()
                continue
            await asyncio.sleep(TICK)
            remaining -= TICK * self.speed
            self.sim_elapsed += TICK * self.speed / max(1, len([j for j in self.journeys.values() if j.active]) or 1)
        if check:
            check()

    async def set_speed(self, speed: float) -> None:
        self.speed = max(0.25, min(20.0, speed))
        await self.broadcast({"type": "time", "speed": self.speed, "paused": not self.resume_event.is_set()})

    async def pause(self) -> None:
        self.resume_event.clear()
        await self.feed("Simulation paused", "system")
        await self.broadcast({"type": "time", "speed": self.speed, "paused": True})

    async def resume(self) -> None:
        self.resume_event.set()
        await self.feed("Simulation resumed", "system")
        await self.broadcast({"type": "time", "speed": self.speed, "paused": False})

    # ------------------------------------------------------------------ movement
    def occupied(self, moving: str) -> set[Tile]:
        return {tuple(a.position) for a in self.agents.values() if a.id != moving and a.status != "WALKING"}  # type: ignore[misc]

    def reserved(self, moving: str) -> set[Tile]:
        out = self.occupied(moving)
        out |= {tuple(a.destination) for a in self.agents.values() if a.id != moving and a.destination}  # type: ignore[misc]
        return out

    async def await_background(self, agent_id: str) -> None:
        task = self.background.pop(agent_id, None)
        if task and not task.done() and task is not asyncio.current_task():
            try:
                await task
            except (Stopped, asyncio.CancelledError):
                pass

    def free_seat(self, patient_id: str) -> Tile:
        taken = self.reserved(patient_id)
        for seat in self.map.rooms["waiting"].get("seats", []):
            if tuple(seat) not in taken:
                return tuple(seat)  # type: ignore[return-value]
        return self.map.seat("waiting", random.randint(0, 7))

    def free_bed(self, patient_id: str) -> Tile:
        taken = self.reserved(patient_id)
        for bed in self.map.rooms["ward"].get("beds", []):
            if tuple(bed) not in taken:
                return tuple(bed)  # type: ignore[return-value]
        return self.map.seat("ward", 0)

    def patient_target(self, patient_id: str, room: str) -> Tile:
        if room == "outside":
            return self.map.spawn
        if room == "waiting":
            return self.free_seat(patient_id)
        if room == "ward":
            return self.free_bed(patient_id)
        spot = self.map.spot(room, "patient")
        return spot if spot not in self.reserved(patient_id) else self.beside(spot, patient_id)

    def beside(self, tile: Tile, mover: str) -> Tile:
        taken = self.reserved(mover)
        x, y = tile
        for cand in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1), (x + 1, y + 1), (x - 1, y + 1), (x + 2, y), (x - 2, y)):
            if self.map.is_walkable(cand) and cand not in taken:
                return cand
        return tile

    async def move(self, agent_id: str, dest: Tile, reason: str, check: Callable[[], None] | None = None,
                   step_id: str | None = None, run_id: str | None = None) -> float:
        agent = self.agents[agent_id]
        dest = tuple(dest)  # type: ignore[assignment]
        if tuple(agent.position) == dest:
            return 0.0
        path = self.map.find_path(tuple(agent.position), dest, self.occupied(agent_id))  # type: ignore[arg-type]
        points = self.map.compress(path)
        duration = (len(path) - 1) / WALK_TILES_PER_SEC
        previous = agent.status
        agent.status, agent.destination = "WALKING", dest
        await self.agent_update(agent)
        await self.broadcast({"type": "move", "agent_id": agent_id, "path": points, "duration_ms": duration * 1000, "step_id": step_id})
        room = self.map.room_at(dest)
        await self.feed(f"{agent.name} → {self.map.rooms[room]['name'] if room in self.map.rooms else room}: {reason}", "move", agent_id, step_id, run_id)
        try:
            await self.sim_sleep(duration, check)
        finally:
            agent.position, agent.destination, agent.room = dest, None, room
            agent.status = previous if previous != "WALKING" else "AVAILABLE"
            self.bump(agent_id, "walk_s", duration)
            await self.agent_update(agent)
        return duration

    def go_home_later(self, agent_id: str) -> None:
        agent = self.agents.get(agent_id)
        if not agent or agent.is_patient or tuple(agent.position) == tuple(agent.home):
            return

        async def go() -> None:
            try:
                lock = self.locks.get(agent_id)
                if lock and lock.locked():
                    return
                await self.move(agent_id, agent.home, "back to station")
            except (Stopped, ValueError):
                pass
        self.background[agent_id] = asyncio.create_task(go())

    # ------------------------------------------------------------------ approvals
    async def request_approval(self, kind: str, title: str, details: dict[str, Any], run_id: str | None,
                               auto: bool = False, check: Callable[[], None] | None = None) -> bool:
        appr = Approval(kind=kind, title=title, details=details, run_id=run_id)  # type: ignore[arg-type]
        self.approvals.append(appr)
        if auto:
            appr.status, appr.decided_at, appr.note = "approved", now_iso(), "auto-approved (setting)"
            await self.broadcast({"type": "approval", "approval": appr.model_dump()})
            await self.feed(f"✅ Auto-approved: {title}", "pass", appr.requested_by, run_id=run_id)
            return True
        future: asyncio.Future = asyncio.get_running_loop().create_future()
        self._decisions[appr.id] = future
        await self.broadcast({"type": "approval", "approval": appr.model_dump()})
        await self.feed(f"🛂 Waiting for your approval: {title}", "warn", appr.requested_by, run_id=run_id)
        while not future.done():
            if check:
                check()
            await asyncio.sleep(0.2)
        return bool(future.result())

    async def decide(self, approval_id: str, approve: bool, note: str = "") -> Approval:
        appr = next((a for a in self.approvals if a.id == approval_id), None)
        if appr is None:
            raise KeyError(approval_id)
        if appr.status != "pending":
            return appr
        appr.status, appr.decided_at, appr.note = ("approved" if approve else "denied"), now_iso(), note
        fut = self._decisions.pop(approval_id, None)
        if fut and not fut.done():
            fut.set_result(approve)
        await self.broadcast({"type": "approval", "approval": appr.model_dump()})
        await self.feed(f"{'✅ Approved' if approve else '⛔ Denied'} by you: {appr.title}" + (f" — {note}" if note else ""),
                        "pass" if approve else "fail", appr.requested_by, run_id=appr.run_id)
        return appr

    def cancel_pending(self, run_id: str) -> None:
        for appr in self.approvals:
            if appr.run_id == run_id and appr.status == "pending":
                appr.status, appr.note = "denied", "cancelled — journey stopped"
                fut = self._decisions.pop(appr.id, None)
                if fut and not fut.done():
                    fut.set_result(False)

    # ------------------------------------------------------------------ staff
    def staff_with_role(self, role: str) -> list[StaffRecord]:
        return [s for s in self.staff.values() if s.role == role]

    def least_busy(self, role: str, department: str | None = None) -> StaffRecord | None:
        options = self.staff_with_role(role)
        if department and settings.ui_mode and role in {"doctor", "emergency"}:
            options = [s for s in options if s.department.lower() == department.lower()]
        if not options:
            return None
        return sorted(options, key=lambda s: (self.locks[s.id].locked(), self.agents[s.id].stats.get("tasks", 0)))[0]

    def next_staff_identity(self, role: str) -> tuple[str, str, str, str]:
        """(agent id, name, station room, gender) for the next hire of this role."""
        rd = ROLE_DEFS[role]
        existing = self.staff_with_role(role)
        used_rooms = {s.room for s in self.staff.values()}
        room = next((r for r in rd["stations"] if r not in used_rooms), rd["stations"][len(existing) % len(rd["stations"])])
        name = rd["names"][len(existing) % len(rd["names"])]
        if any(s.name == name for s in self.staff.values()):
            name = f"{name} {len(existing) + 1}"
        prefix = {"receptionist": "R", "doctor": "D", "emergency": "E", "nurse": "N", "lab": "L", "radiology": "RD",
                  "pharmacist": "PH", "billing": "B", "ward": "W"}[role]
        n = 1
        while f"{prefix}{n:03d}" in self.staff:
            n += 1
        gender = rd["gender"] if not name.startswith("Dr. Meena") and not name.startswith("Dr. Leela") else "female"
        return f"{prefix}{n:03d}", name, room, gender

    async def hire(self, role: str, run_id: str | None, adapter: Any, step_id: str, validator: Any,
                   check: Callable[[], None] | None = None, pre_approved: bool = False, department: str | None = None) -> StaffRecord | None:
        """Super Admin hires a staff member for `role`: approval -> HMS account creation -> new agent walks in."""
        rd = ROLE_DEFS[role]
        agent_id, name, room, gender = self.next_staff_identity(role)
        sa = self.agents[SUPER_ADMIN_ID]
        patient = self.journeys[run_id].patient_name if run_id in self.journeys else None
        label = rd["label"] + (f" — {department}" if department and rd.get("doctor") else "")
        details = {"role": label, "name": name, "station": self.map.rooms[room]["name"], "agent_id": agent_id,
                   "how": "On Medora's screens (Users › Create User" + (", Doctors › Create Doctor, Account link" if rd.get("doctor") else "") + ")"
                          if settings.ui_mode else "Through Medora's API",
                   "why": f"Patient {patient} needs a {rd['label'].lower()} and nobody is on staff." if patient else "Requested by you.",
                   "hms_operations": (["GET /api/roles", "GET /api/departments/active"] + (["GET /api/specializations", "POST /api/doctors"] if rd.get("doctor") else [])
                                      + ["POST /api/users", "GET /api/users/{id}", "POST /api/auth/login (as the new user)"])}
        await self.say(SUPER_ADMIN_ID, f"We need a {rd['label'].lower()}. Requesting approval to hire {name}.", run_id=run_id, hold=True, check=check)
        if pre_approved:
            details["why"] = "You asked the Super Admin to hire."
        approved = await self.request_approval("hire", f"Hire {label}: {name}", details, run_id,
                                               auto=self.settings["auto_approve_hiring"] or pre_approved, check=check)
        if not approved:
            await self.say(SUPER_ADMIN_ID, f"Understood — I won't hire a {rd['label'].lower()}.", run_id=run_id)
            return None
        sa.status, sa.current_task = "WORKING", f"Creating HMS account for {name}"
        await self.agent_update(sa)
        await self.say(SUPER_ADMIN_ID, f"Approved! Creating {name}'s account in the HMS…", run_id=run_id, hold=True, check=check)
        try:
            if settings.ui_mode:
                created = await self._hire_on_screen(role, name, gender, department, adapter, step_id, validator)
            else:
                created = await adapter.hire_staff(role, rd, name, gender, step_id, validator)
        finally:
            sa.status, sa.current_task = "AVAILABLE", None
            await self.agent_update(sa)
        name = created.get("name", name)
        record = StaffRecord(id=agent_id, name=name, role=role, room=room, color=rd["color"], gender=gender, permissions=list(rd["permissions"]),
                             hms_user_id=created["user_id"], hms_username=created["username"], hms_password=created["password"],
                             hms_doctor_id=created.get("doctor_id"), department=created.get("department", ""),
                             hired_for=patient or "manual request", hms_target=settings.effective_base_url)
        self.staff[agent_id] = record
        storage.save_staff(record)
        self.tokens[agent_id] = created["token"]
        agent = self._spawn_staff_agent(record, at_station=False)
        self.bump(SUPER_ADMIN_ID, "hires")
        await self.agent_update(agent)
        await self.broadcast({"type": "staff", "staff": record.public()})
        await self.feed(f"🆕 {name} joined as {rd['label']} (HMS user {created['username']}, role {created.get('role_name')})", "pass", agent_id, run_id=run_id)
        await self.say(SUPER_ADMIN_ID, f"Welcome aboard, {name}! Your station is {self.map.rooms[room]['name']}.", run_id=run_id)
        await self.move(agent_id, agent.home, f"first day — heading to {self.map.rooms[room]['name']}", check)
        await self.say(agent_id, f"Hi everyone! {name}, {rd['label'].lower()}, reporting for duty.", run_id=run_id, hold=True, check=check)
        if settings.ui_mode:
            asyncio.create_task(self.warm_screen(agent_id))  # their computer comes on with Medora signed in
        return record

    async def _hire_on_screen(self, role: str, name: str, gender: str, department: str | None, adapter: Any, step_id: str,
                              v: Any) -> dict[str, Any]:
        """The Super Admin creates the account on Medora's own screens (verified through the API afterwards)."""
        from .ui import medora_ui as ui
        from .ui.browser import BROWSER
        screen = await BROWSER.screen(SUPER_ADMIN_ID)
        await ui.login(screen, *settings.credentials, who="Super Admin")
        # Medora may already have staff with this name: use a distinct one so every screen/dropdown is unambiguous
        from .connectors.base import pick as _pick, rows as _rows
        _, users = await adapter.http.call("GET", "/api/users", step_id=step_id, agent_id=SUPER_ADMIN_ID)
        _, docs = await adapter.http.call("GET", "/api/doctors", step_id=step_id, agent_id=SUPER_ADMIN_ID)
        taken = {str(_pick(u, "fullName", default="")).lower() for u in _rows(users)} | {str(_pick(d, "name", default="")).lower() for d in _rows(docs)}
        base, n = name, 2
        while name.lower() in taken:
            name, n = f"{base} {chr(64 + n)}", n + 1  # "Dr. Arun Kumar B"
        user = await ui.create_user(screen, adapter.http, v, role, name, gender, department, step_id)
        out = {**user, "department": user["department"], "name": name}
        if ROLE_DEFS[role].get("doctor"):
            doc = await ui.create_doctor(screen, adapter.http, v, name, gender, department or "General Medicine", step_id)
            await ui.link_doctor_account(screen, adapter.http, v, doc["doctor_id"], doc["doctor_code"], user["username"], step_id)
            out.update(doctor_id=doc["doctor_id"], department=doc["department"])
        await screen.set_banner("Super Admin — idle")
        out["token"] = await adapter.login_as(user["username"], user["password"], step_id, SUPER_ADMIN_ID)
        return out

    async def record_incident(self, agent_id: str, step_title: str, error: str, run_id: str | None = None, capture: bool = True) -> None:
        """An agent hit an error: freeze-frame their Medora screen and keep it in the 'Errors to fix' list."""
        import base64
        from .models import new_id
        image, url = None, ""
        if settings.ui_mode and capture:
            from .ui.browser import BROWSER
            screen = BROWSER.screens.get(agent_id)
            if screen:
                try:
                    await screen.set_banner(f"⚠ {error[:150]}", error=True)
                    image = base64.b64encode(await screen.page.screenshot(type="jpeg", quality=65)).decode()
                    url = screen.page.url
                except Exception:
                    pass
        agent = self.agents.get(agent_id)
        journey = self.journeys.get(run_id or "")
        inc = {"id": new_id("ERR"), "at": now_iso(), "sim_clock": self.sim_clock(), "agent_id": agent_id,
               "agent_name": agent.name if agent else agent_id, "step": step_title, "error": error, "run_id": run_id,
               "patient": journey.patient_name if journey else None, "url": url, "image": image}
        self.incidents.append(inc)
        del self.incidents[:-40]
        await self.broadcast({"type": "incident", "incident": inc})

    async def warm_screen(self, agent_id: str) -> None:
        """Sign the agent in to Medora and leave their home page open, so their monitor is live straight away."""
        from .ui import medora_ui as ui
        from .ui.browser import BROWSER, UiError
        try:
            screen = await BROWSER.screen(agent_id)
            if agent_id == SUPER_ADMIN_ID:
                user, pw, who = *settings.credentials, "Super Admin"
            else:
                s = self.staff[agent_id]
                user, pw, who = s.hms_username, s.hms_password, s.name
                if s.role in {"doctor", "emergency"} and settings.hms_doctor_ui_url:
                    screen.base_url = settings.hms_doctor_ui_url
            await ui.login(screen, user, pw, who=who)
            await screen.set_banner(f"{who} — signed in, waiting for work")
        except (UiError, Exception) as exc:  # a login problem is exactly the kind of error the tester wants to see
            await self.record_incident(agent_id, "Sign in to Medora", str(exc))

    async def warm_all_screens(self) -> None:
        for aid in [SUPER_ADMIN_ID, *self.staff]:
            await self.warm_screen(aid)

    async def push_screen(self, agent_id: str, frame: dict[str, Any]) -> None:
        self.screens[agent_id] = frame
        await self.broadcast({"type": "screen", "agent_id": agent_id, **frame})

    async def ensure_token(self, staff: StaffRecord, adapter: Any, step_id: str | None) -> str:
        if staff.id not in self.tokens:
            self.tokens[staff.id] = await adapter.login_as(staff.hms_username, staff.hms_password, step_id, staff.id)
        return self.tokens[staff.id]

    # ------------------------------------------------------------------ patients
    def new_patient_id(self) -> str:
        self.patient_seq += 1
        return f"P{self.patient_seq:03d}"

    def add_patient(self, patient_id: str, name: str, gender: str, run_id: str) -> AgentState:
        spawn = self.map.spawn
        x = max(1, min(self.map.cols - 2, spawn[0] + (self.patient_seq % 5) - 2))
        agent = AgentState(id=patient_id, name=name, role="patient", department="Patient", color="#ef4444", home=(x, spawn[1]),
                           position=(x, spawn[1]), room="outside", status="WAITING", is_patient=True, gender=gender, run_id=run_id,
                           permissions=["PATIENT_ARRIVAL", "PATIENT_EXIT"])
        self.agents[patient_id] = agent
        return agent

    async def remove_patient(self, patient_id: str) -> None:
        if self.agents.pop(patient_id, None):
            await self.broadcast({"type": "remove", "agent_id": patient_id})

    # ------------------------------------------------------------------ reset
    async def reset(self) -> None:
        """Start from scratch: stop journeys, fire all staff (in the simulator), clear approvals."""
        for j in list(self.journeys.values()):
            await j.stop()
        for j in list(self.journeys.values()):
            if j.task:
                try:
                    await asyncio.wait_for(asyncio.shield(j.task), 5)
                except Exception:
                    pass
        storage.clear_staff()
        self.staff.clear()
        self.tokens.clear()
        self.approvals.clear()
        self.journeys.clear()
        self.feed_log.clear()
        self.sim_elapsed = 0.0
        self.load()
        await self.feed("Hospital reset — only the Super Admin is on site. Send a patient to begin.", "system")
        await self.broadcast(self.snapshot())


WORLD = World()
