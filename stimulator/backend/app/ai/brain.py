"""AI brain for hospital agents (Claude).

- The API key is entered in the UI, stored server-side in backend/ai_settings.json (git-ignored) and is
  never sent back to the browser (only a masked hint).
- AI only *talks*: agents chat with the tester and narrate/explain in speech bubbles. HMS operations,
  validations and PASS/FAIL stay deterministic and are never decided by the model.
"""
from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from typing import Any

import anthropic

from ..config import BACKEND_DIR

log = logging.getLogger("ai")
SETTINGS_PATH = Path(os.environ.get("SIM_AI_SETTINGS", str(BACKEND_DIR / "ai_settings.json")))
MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"]
DEFAULTS: dict[str, Any] = {"api_key": "", "model": "claude-opus-5-5", "narration": True, "disabled_agents": [], "agent_keys": {}}


def load() -> dict[str, Any]:
    try:
        return {**DEFAULTS, **json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))}
    except (OSError, ValueError):
        return dict(DEFAULTS)


def save(settings: dict[str, Any]) -> None:
    SETTINGS_PATH.write_text(json.dumps(settings, indent=2), encoding="utf-8")


def api_key() -> str:
    return load()["api_key"] or os.environ.get("ANTHROPIC_API_KEY", "")


def key_for(agent_id: str | None) -> str:
    """An agent's own key if it was given one, else the shared key."""
    s = load()
    return (s["agent_keys"].get(agent_id or "") or "") or api_key()


def _hint(key: str) -> str:
    return f"{key[:7]}…{key[-4:]}" if len(key) > 12 else ("set" if key else "")


def public_view() -> dict[str, Any]:
    s = load()
    key = api_key()
    return {"configured": bool(key), "key_hint": _hint(key),
            "key_source": "settings" if s["api_key"] else ("environment" if key else None),
            "model": s["model"], "models": MODELS, "narration": s["narration"], "disabled_agents": s["disabled_agents"],
            "agent_keys": {aid: _hint(k) for aid, k in s["agent_keys"].items() if k}}


def agent_enabled(agent_id: str) -> bool:
    return bool(key_for(agent_id)) and agent_id not in load()["disabled_agents"]


def set_agent_key(agent_id: str, key: str | None) -> None:
    s = load()
    if key:
        s["agent_keys"][agent_id] = key
    else:
        s["agent_keys"].pop(agent_id, None)
    save(s)


def client(agent_id: str | None = None) -> anthropic.AsyncAnthropic:
    key = key_for(agent_id)
    if not key:
        raise RuntimeError("No Claude API key for this agent. Give it one, or connect a shared key in AI settings.")
    return anthropic.AsyncAnthropic(api_key=key, max_retries=1, timeout=60)


def friendly_error(exc: Exception) -> str:
    if isinstance(exc, anthropic.AuthenticationError):
        return "The API key was rejected (invalid or revoked)."
    if isinstance(exc, anthropic.PermissionDeniedError):
        return "This API key is not allowed to use the selected model."
    if isinstance(exc, anthropic.RateLimitError):
        return "Rate limited by the Claude API — try again in a moment."
    if isinstance(exc, anthropic.APIConnectionError):
        return "Could not reach the Claude API (network)."
    if isinstance(exc, anthropic.APIStatusError):
        return f"Claude API error {exc.status_code}: {getattr(exc, 'message', exc)}"
    return str(exc)


def _text(response: Any) -> str:
    if response.stop_reason == "refusal":
        return "(I'd rather not answer that one.)"
    return "".join(b.text for b in response.content if b.type == "text").strip()


PERSONA = """You are {name}, the {role} (agent id {id}) in a VIRTUAL hospital used to test hospital management
software (HMS). Everything here is a simulation with synthetic patients; you are a software-testing agent, not
a real clinician. Speak in first person, warm and concise, like a colleague on shift.
Your department: {department}. Step types you are permitted to perform: {permissions}.
Ground rules:
- Only state facts present in the run data below (your tasks, the feed, step results, API calls). If something
  is not in the data, say you don't know. Never claim an HMS action succeeded unless the data says PASS.
- When asked about a failure, explain it from the recorded error/check, in plain words, and suggest what a tester
  could check in the HMS.
- Do not give real medical advice; clinical values come from the predefined test scenario.
"""


def run_digest(run: Any, agent_id: str) -> str:
    """Compact, factual view of the run for the model."""
    if run is None:
        return "No test is running. You are at your station waiting for work."
    agent = next((a for a in run.agents if a.id == agent_id), None)
    steps = {s.id: s for s in run.workflow.steps}
    lines = [f"Run {run.id} '{run.scenario_title}' status={run.status} overall={run.overall or 'in progress'}",
             f"Patient: {run.scenario.patient_name}, {run.scenario.age}y {run.scenario.gender}, {run.scenario.patient_type}, symptoms: {run.scenario.symptoms}"]
    if agent:
        lines.append(f"You: status={agent.status}, room={agent.room}, current task={agent.current_task}, queue={agent.task_queue}")
    lines.append("Workflow results:")
    for r in run.results:
        s = steps.get(r.step_id)
        who = "YOU" if r.agent_id == agent_id else r.agent_id
        lines.append(f"- {r.step_id} {s.title if s else ''} [{who}] {r.status}" + (f" — {r.actual}" if r.actual else "") + (f" — error: {r.error}" if r.error else ""))
    mine = [f for f in run.feed if f.agent_id == agent_id][-15:]
    if mine:
        lines.append("Your recent activity:")
        lines += [f"  {f.sim_clock} {f.message}" for f in mine]
    calls = [c for c in run.api_calls if c.agent_id == agent_id][-8:]
    if calls:
        lines.append("Your recent HMS calls:")
        lines += [f"  {c.method} {c.endpoint} -> {c.status} {'OK' if c.ok else 'FAILED: ' + (c.error or '')}" for c in calls]
    return "\n".join(lines)


async def chat(agent: dict[str, Any], run: Any, history: list[dict[str, str]], message: str) -> str:
    s = load()
    system = PERSONA.format(**agent) + "\nRUN DATA:\n" + run_digest(run, agent["id"])
    messages = [{"role": m["role"], "content": m["content"]} for m in history[-12:] if m.get("role") in {"user", "assistant"} and m.get("content")]
    messages.append({"role": "user", "content": message})
    response = await client(agent["id"]).messages.create(model=s["model"], max_tokens=2000, system=system, messages=messages,
                                              output_config={"effort": "low"})
    return _text(response) or "(no reply)"


async def narrate(agent: dict[str, Any], run: Any, situation: str) -> str | None:
    """One short in-character line for a speech bubble. Returns None on any failure (never blocks the test)."""
    try:
        s = load()
        system = PERSONA.format(**agent) + "\nRUN DATA:\n" + run_digest(run, agent["id"]) + \
            "\nReply with ONE short spoken line (max 14 words), no quotes, no emojis."
        response = await client(agent["id"]).messages.create(model=s["model"], max_tokens=600, system=system,
                                                  messages=[{"role": "user", "content": situation}], output_config={"effort": "low"})
        line = _text(response).splitlines()[0].strip().strip('"') if _text(response) else ""
        return line[:140] or None
    except Exception as exc:  # narration is decoration; report but never fail the run
        log.warning("narration failed: %s", friendly_error(exc))
        return None


async def test_key(key: str, model: str) -> str:
    c = anthropic.AsyncAnthropic(api_key=key, max_retries=0, timeout=30)
    response = await c.messages.create(model=model, max_tokens=300, output_config={"effort": "low"},
                                       messages=[{"role": "user", "content": "Reply with exactly: ready"}])
    return _text(response)
