"""Optional Claude-powered interpreter (structured outputs).

Claude only *selects* step types from the fixed catalog and *extracts* the predefined test data
written in the scenario. Agent assignment, locations, HMS operations, validations and dependencies
are still produced by the deterministic builder, so Claude cannot invent HMS operations.
Enabled when AI_INTERPRETER=claude, or AI_INTERPRETER=auto and ANTHROPIC_API_KEY is set.
"""
from __future__ import annotations

import os

from pydantic import BaseModel, Field

from ..config import settings
from ..models import ScenarioInput, Workflow
from . import rules
from .catalog import STEP_TYPES, catalog_for_prompt


class PlanStep(BaseModel):
    type: str = Field(description="One step type key from the catalog")
    title: str = Field(description="Short title for this step in this scenario")


class PlanLab(BaseModel):
    name: str
    result_value: str = Field(description="Predefined synthetic result stated in (or implied as normal by) the scenario")
    unit: str = ""
    reference_range: str = ""


class PlanMedicine(BaseModel):
    name: str
    dosage: str = "1 tablet"
    frequency: str = "1-0-1"
    duration_days: int = 3
    quantity: int = 6


class PlanVitals(BaseModel):
    bp_systolic: int | None = None
    bp_diastolic: int | None = None
    pulse_rate: int | None = None
    temperature_f: float | None = None
    spo2: int | None = None
    weight_kg: float | None = None


class ScenarioPlan(BaseModel):
    steps: list[PlanStep]
    lab_tests: list[PlanLab] = Field(default_factory=list)
    imaging_studies: list[str] = Field(default_factory=list)
    medicines: list[PlanMedicine] = Field(default_factory=list)
    vitals: PlanVitals = Field(default_factory=PlanVitals)
    diagnosis: str = ""
    examination_notes: str = ""
    notes: list[str] = Field(default_factory=list)


SYSTEM = f"""You convert a hospital *software-testing* scenario into a workflow for a hospital simulator.
The simulator drives synthetic test data through a Hospital Management System; nothing here is real
patient care. Choose steps ONLY from this catalog, in execution order:
{catalog_for_prompt()}

Rules:
- Include only steps the scenario requires. Do not add departments the scenario does not mention,
  except: an OP visit with no prescription ends with COMPLETE_CONSULTATION; tests a doctor orders are
  followed by DOCTOR_REVIEW; the patient ends with PATIENT_EXIT unless they stay admitted.
- Clinical values (tests, results, medicines, vitals, diagnosis) must come from the scenario text. If
  the scenario asks for a test without a result, use a normal synthetic result and say so in notes.
  Never invent medicines the scenario does not imply; if none are named, use the minimal symptomatic one
  and say so in notes.
- notes: short bullets explaining each assumption."""


def claude_available() -> bool:
    from ..ai import brain
    return bool(brain.api_key() or os.environ.get("ANTHROPIC_AUTH_TOKEN"))


def _match_from(name: str, table: list[dict]) -> list[str]:
    low = name.lower()
    for row in table:
        if any(alias in low for alias in row["match"]):
            return row["match"]
    return [low]


def interpret_with_claude(s: ScenarioInput) -> Workflow:
    import anthropic
    from ..ai import brain

    client = anthropic.Anthropic(api_key=brain.api_key()) if brain.api_key() else anthropic.Anthropic()
    user = (
        f"Scenario title: {s.title}\nPatient: {s.patient_name}, {s.age}y, {s.gender}; type {s.patient_type}; "
        f"arrival {s.arrival_type}; severity {s.severity}; department {s.department}; appointment {s.appointment_status}\n"
        f"Existing synthetic patient id: {s.existing_patient_id or 'none'}\nSymptoms: {s.symptoms}\n"
        f"Scenario description:\n{s.description}\nExpected workflow: {s.expected_workflow}\n"
        f"Special test instructions: {s.special_instructions}\nExpected outcomes: {s.expected_outcomes}"
    )
    response = client.messages.parse(
        model=brain.load()["model"] if brain.api_key() else settings.claude_model,
        max_tokens=16000,
        output_config={"effort": "medium"},
        system=SYSTEM,
        messages=[{"role": "user", "content": user}],
        output_format=ScenarioPlan,
    )
    if response.stop_reason == "refusal":
        raise RuntimeError("Claude declined to interpret this scenario")
    plan: ScenarioPlan | None = response.parsed_output
    if plan is None:
        raise RuntimeError(f"No structured plan returned (stop_reason={response.stop_reason})")

    notes = [f"Interpreted by {settings.claude_model}."] + list(plan.notes)
    types: list[str] = []
    titles: dict[int, str] = {}
    for step in plan.steps:
        if step.type not in STEP_TYPES:
            notes.append(f"Dropped unknown step type proposed by the model: {step.type}")
            continue
        if step.type in {"PATIENT_REGISTRATION"} and s.existing_patient_id.strip():
            continue
        titles[len(types)] = step.title
        types.append(step.type)
    if not types or types[0] != "PATIENT_ARRIVAL":
        types.insert(0, "PATIENT_ARRIVAL")
        titles = {k + 1: v for k, v in titles.items()}

    lab_ref = {t["name"]: t for t in rules.LAB_TESTS}
    labs = [{"name": l.name, "match": _match_from(l.name, rules.LAB_TESTS), "result_value": l.result_value,
             "unit": l.unit, "reference_range": l.reference_range or next((r["reference_range"] for n, r in lab_ref.items() if n == l.name), "")}
            for l in plan.lab_tests]
    meds = [{"name": m.name, "match": _match_from(m.name, rules.MEDICINES), "dosage": m.dosage, "frequency": m.frequency,
             "durationDays": m.duration_days, "quantity": m.quantity, "route": "oral", "instructions": "As directed"} for m in plan.medicines]
    imaging = [{"match": _match_from(study, rules.IMAGING), "study_name": study} for study in plan.imaging_studies]
    vitals = rules.extract_vitals(s)
    v = plan.vitals
    for key, val in (("bpSystolic", v.bp_systolic), ("bpDiastolic", v.bp_diastolic), ("pulseRate", v.pulse_rate),
                     ("temperatureF", v.temperature_f), ("spo2", v.spo2), ("weightKg", v.weight_kg)):
        if val is not None:
            vitals[key] = val
    params = rules.build_params(s, labs=labs or None, meds=meds or None, imaging=imaging or None, vitals=vitals,
                                diagnosis=(plan.diagnosis + " (simulated)") if plan.diagnosis else None,
                                notes_text=plan.examination_notes or None)
    from . import build_workflow
    return build_workflow(s, types, params, "claude", notes, titles)
