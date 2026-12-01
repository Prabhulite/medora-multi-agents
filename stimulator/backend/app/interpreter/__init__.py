"""Scenario interpreter: natural-language scenario -> structured, editable workflow."""
from __future__ import annotations

import logging
from typing import Any

from ..config import settings
from ..models import ScenarioInput, Workflow, WorkflowStep
from . import rules
from .catalog import ROLE_DEFS, STEP_TYPES, agent_for, role_permits

log = logging.getLogger("interpreter")


def build_workflow(s: ScenarioInput, step_types: list[str], params: dict[str, dict[str, Any]],
                   interpreter: str, notes: list[str], titles: dict[int, str] | None = None) -> Workflow:
    ipd = "WARD_ADMISSION" in step_types
    doctor_role = "@emergency" if s.patient_type == "Emergency" else "@doctor"
    steps: list[WorkflowStep] = []
    for index, step_type in enumerate(step_types):
        meta = STEP_TYPES[step_type]
        agent_id = agent_for(step_type, s.department, s.patient_type)
        location, patient_location = meta["location"], meta["patient_location"]
        if step_type == "DISCHARGE" and not ipd:  # OPD discharge = doctor confirms the visit is closed
            agent_id, location, patient_location = doctor_role, "@doctor", "@doctor"
        sid = f"S{index + 1:02d}"
        steps.append(WorkflowStep(
            id=sid, type=step_type, title=(titles or {}).get(index) or meta["title"], agent_id=agent_id,
            location=location, patient_location=patient_location,
            operations=list(meta["operations"]), expected=meta["expected"], validations=list(meta["validations"]),
            params=dict(params.get(step_type, {})),
            completion="All validations pass" if meta["operations"] else "Movement completed",
        ))
    recompute_dependencies(steps)
    return Workflow(steps=steps, interpreter=interpreter, notes=notes)


def recompute_dependencies(steps: list[WorkflowStep]) -> None:
    """A step depends on the latest earlier step that provides each value it requires."""
    for i, step in enumerate(steps):
        deps: list[str] = []
        for need in STEP_TYPES.get(step.type, {}).get("requires", []):
            provider = next((p for p in reversed(steps[:i]) if need in STEP_TYPES.get(p.type, {}).get("provides", [])
                             or (need == "patient_id" and p.type == "RECEPTION_LOOKUP")), None)
            if provider and provider.id not in deps:
                deps.append(provider.id)
        step.depends_on = deps


def validate_workflow(wf: Workflow) -> list[str]:
    """Problems that make a (possibly hand-edited) workflow unrunnable."""
    problems: list[str] = []
    seen: set[str] = set()
    for step in wf.steps:
        if step.type not in STEP_TYPES:
            problems.append(f"{step.id}: unknown step type '{step.type}'")
            continue
        role = step.agent_id.lstrip("@")
        if step.agent_id != "@patient" and not (role in ROLE_DEFS and role_permits(role, step.type)):
            problems.append(f"{step.id}: role '{step.agent_id}' cannot perform {step.type}")
        if step.id in seen:
            problems.append(f"Duplicate step id {step.id}")
        seen.add(step.id)
    return problems


def interpret_rules(s: ScenarioInput) -> Workflow:
    step_types, notes = rules.select_step_types(s)
    from ..config import settings
    if settings.ui_mode and s.patient_type != "Emergency":
        from .catalog import adapt_for_screens
        step_types = adapt_for_screens(step_types)
        notes.append("Screen mode: registration + check-in (with complaint & vitals) happen on Medora's OP Checkin screen, as at a real front desk.")
    return build_workflow(s, step_types, rules.build_params(s), "rules", notes)


def interpret(s: ScenarioInput, mode: str | None = None) -> Workflow:
    mode = (mode or settings.ai_interpreter).lower()
    if mode in {"claude", "auto"}:
        try:
            from .llm import interpret_with_claude, claude_available
            if mode == "claude" or claude_available():
                return interpret_with_claude(s)
        except Exception as exc:  # any failure -> deterministic fallback, and say so
            log.warning("Claude interpreter failed, using rules: %s", exc)
            wf = interpret_rules(s)
            wf.notes.insert(0, f"Claude interpreter unavailable ({type(exc).__name__}: {str(exc)[:160]}); rule-based fallback used.")
            return wf
    return interpret_rules(s)
