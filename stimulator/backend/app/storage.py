"""SQLite persistence for the scenario library and execution history (stdlib only).

Kept behind this small module so it can be swapped for PostgreSQL later without touching callers.
"""
from __future__ import annotations

import json
import sqlite3
import threading
from contextlib import contextmanager

from .config import settings
from .models import Run, Scenario, StaffRecord

_lock = threading.Lock()


@contextmanager
def _conn():
    with _lock:
        conn = sqlite3.connect(settings.db_path)
        try:
            yield conn
            conn.commit()
        finally:
            conn.close()


def init_db() -> None:
    with _conn() as c:
        c.execute("CREATE TABLE IF NOT EXISTS scenarios (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at TEXT NOT NULL)")
        c.execute("CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, scenario_id TEXT NOT NULL, data TEXT NOT NULL, started_at TEXT)")
        c.execute("CREATE INDEX IF NOT EXISTS idx_runs_scenario ON runs(scenario_id)")
        c.execute("CREATE TABLE IF NOT EXISTS staff (id TEXT PRIMARY KEY, data TEXT NOT NULL)")


def save_staff(s: StaffRecord) -> None:
    with _conn() as c:
        c.execute("INSERT OR REPLACE INTO staff (id, data) VALUES (?, ?)", (s.id, s.model_dump_json()))


def list_staff() -> list[StaffRecord]:
    with _conn() as c:
        rows = c.execute("SELECT data FROM staff ORDER BY id").fetchall()
    return [StaffRecord.model_validate_json(r[0]) for r in rows]


def clear_staff() -> None:
    with _conn() as c:
        c.execute("DELETE FROM staff")


def max_patient_seq() -> int:
    with _conn() as c:
        rows = c.execute("SELECT json_extract(data, '$.patient_agent_id') FROM runs").fetchall()
    nums = [int(r[0][1:]) for r in rows if r[0] and str(r[0])[1:].isdigit()]
    return max(nums, default=0)


def save_scenario(s: Scenario) -> Scenario:
    with _conn() as c:
        c.execute("INSERT OR REPLACE INTO scenarios (id, data, updated_at) VALUES (?, ?, ?)", (s.id, s.model_dump_json(), s.updated_at))
    return s


def get_scenario(sid: str) -> Scenario | None:
    with _conn() as c:
        row = c.execute("SELECT data FROM scenarios WHERE id = ?", (sid,)).fetchone()
    return Scenario.model_validate_json(row[0]) if row else None


def list_scenarios() -> list[Scenario]:
    with _conn() as c:
        rows = c.execute("SELECT data FROM scenarios ORDER BY updated_at DESC").fetchall()
    return [Scenario.model_validate_json(r[0]) for r in rows]


def delete_scenario(sid: str) -> bool:
    with _conn() as c:
        cur = c.execute("DELETE FROM scenarios WHERE id = ?", (sid,))
        c.execute("DELETE FROM runs WHERE scenario_id = ?", (sid,))
    return cur.rowcount > 0


def save_run(run: Run) -> None:
    with _conn() as c:
        c.execute("INSERT OR REPLACE INTO runs (id, scenario_id, data, started_at) VALUES (?, ?, ?, ?)",
                  (run.id, run.scenario_id, run.model_dump_json(), run.started_at))


def get_run(rid: str) -> Run | None:
    with _conn() as c:
        row = c.execute("SELECT data FROM runs WHERE id = ?", (rid,)).fetchone()
    return Run.model_validate_json(row[0]) if row else None


def list_runs(scenario_id: str | None = None) -> list[dict]:
    """Lightweight summaries (no API payloads)."""
    with _conn() as c:
        if scenario_id:
            rows = c.execute("SELECT data FROM runs WHERE scenario_id = ? ORDER BY started_at DESC", (scenario_id,)).fetchall()
        else:
            rows = c.execute("SELECT data FROM runs ORDER BY started_at DESC LIMIT 200").fetchall()
    out = []
    for (data,) in rows:
        d = json.loads(data)
        counts: dict[str, int] = {}
        for r in d.get("results", []):
            counts[r["status"]] = counts.get(r["status"], 0) + 1
        out.append({"id": d["id"], "scenario_id": d["scenario_id"], "scenario_title": d.get("scenario_title"), "test_case_id": d.get("test_case_id"),
                    "patient_name": d.get("scenario", {}).get("patient_name"), "patient_agent_id": d.get("patient_agent_id"),
                    "documents": len(d.get("documents", [])),
                    "status": d["status"], "overall": d.get("overall"), "started_at": d.get("started_at"), "ended_at": d.get("ended_at"),
                    "hms_mode": d.get("hms_mode"), "counts": counts, "api_calls": len(d.get("api_calls", []))})
    return out
