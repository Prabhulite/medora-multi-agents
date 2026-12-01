"""Deterministic, rule-based scenario interpreter.

It never makes clinical decisions: every clinical value comes either from the tester's
scenario text or from the fixed synthetic tables below (approved simulation rules), and the
tester can edit all of it in the workflow preview before the run starts.
"""
from __future__ import annotations

import re
from typing import Any

from ..models import ScenarioInput

# ---------------------------------------------------------------- synthetic reference tables
LAB_TESTS: list[dict[str, Any]] = [
    {"key": "cbc", "name": "Complete Blood Count (CBC)", "match": ["cbc", "complete blood count", "haemogram", "hemogram"],
     "triggers": [r"\bcbc\b", r"blood count", r"haemogram|hemogram"],
     "result_value": "Hb 13.8 g/dL; WBC 11,200 /cumm; Platelets 2.1 lakh/cumm", "unit": "", "reference_range": "Hb 13-17; WBC 4,000-11,000; Plt 1.5-4.5 lakh"},
    {"key": "dengue", "name": "Dengue NS1 Antigen", "match": ["dengue", "ns1"], "triggers": [r"dengue", r"\bns1\b"],
     "result_value": "Negative", "unit": "", "reference_range": "Negative"},
    {"key": "malaria", "name": "Malaria Parasite (Smear)", "match": ["malaria", "mp smear", "peripheral smear"], "triggers": [r"malaria"],
     "result_value": "Not seen", "unit": "", "reference_range": "Not seen"},
    {"key": "sugar", "name": "Blood Sugar (Random)", "match": ["blood sugar", "glucose", "rbs", "sugar"], "triggers": [r"sugar|glucose|diabet|\brbs\b"],
     "result_value": "142", "unit": "mg/dL", "reference_range": "70-140"},
    {"key": "lft", "name": "Liver Function Test", "match": ["liver function", "lft"], "triggers": [r"\blft\b|liver"],
     "result_value": "Within normal limits", "unit": "", "reference_range": "See report"},
    {"key": "rft", "name": "Renal Function Test", "match": ["renal function", "kidney function", "rft"], "triggers": [r"\brft\b|kidney|renal"],
     "result_value": "Creatinine 0.9", "unit": "mg/dL", "reference_range": "0.7-1.3"},
    {"key": "urine", "name": "Urine Routine", "match": ["urine"], "triggers": [r"urine"],
     "result_value": "Pus cells 2-3 /hpf; no sugar; no albumin", "unit": "", "reference_range": "Pus cells 0-5 /hpf"},
    {"key": "crp", "name": "C-Reactive Protein", "match": ["c-reactive", "crp"], "triggers": [r"\bcrp\b|c-reactive"],
     "result_value": "8.2", "unit": "mg/L", "reference_range": "< 6"},
    {"key": "widal", "name": "Widal Test", "match": ["widal", "typhoid"], "triggers": [r"widal|typhoid"],
     "result_value": "Non-reactive", "unit": "", "reference_range": "Non-reactive"},
    {"key": "thyroid", "name": "Thyroid Profile", "match": ["thyroid", "tsh"], "triggers": [r"thyroid|\btsh\b"],
     "result_value": "TSH 2.4", "unit": "mIU/L", "reference_range": "0.4-4.0"},
]

IMAGING: list[dict[str, Any]] = [
    {"key": "xray", "match": ["x-ray", "xray", "x ray", "radiograph"], "triggers": [r"x-?\s?ray|radiograph"], "study_name": "X-ray chest PA view"},
    {"key": "usg", "match": ["ultrasound", "usg", "sonography"], "triggers": [r"ultrasound|\busg\b|sonograph"], "study_name": "USG abdomen"},
    {"key": "ct", "match": ["ct", "computed tomography"], "triggers": [r"\bct\b|ct scan|computed tomography"], "study_name": "CT brain plain"},
    {"key": "mri", "match": ["mri", "magnetic"], "triggers": [r"\bmri\b"], "study_name": "MRI lumbar spine"},
]

MEDICINES: list[dict[str, Any]] = [
    {"key": "paracetamol", "name": "Paracetamol 650 mg Tablet", "match": ["paracetamol 650", "paracetamol"], "triggers": [r"paracetamol|fever|headache|body ache|pain"],
     "dosage": "1 tablet", "frequency": "1-1-1", "durationDays": 3, "quantity": 9, "route": "oral", "instructions": "After food"},
    {"key": "pantoprazole", "name": "Pantoprazole 40 mg Tablet", "match": ["pantoprazole"], "triggers": [r"pantoprazole|acidity|gastric|gastritis|heartburn"],
     "dosage": "1 tablet", "frequency": "1-0-0", "durationDays": 5, "quantity": 5, "route": "oral", "instructions": "Before food"},
    {"key": "cetirizine", "name": "Cetirizine 10 mg Tablet", "match": ["cetirizine"], "triggers": [r"cetirizine|cold|sneez|allerg|runny nose"],
     "dosage": "1 tablet", "frequency": "0-0-1", "durationDays": 5, "quantity": 5, "route": "oral", "instructions": "At night"},
    {"key": "amoxicillin", "name": "Amoxicillin 500 mg Capsule", "match": ["amoxicillin 500", "amoxicillin"], "triggers": [r"amoxicillin|antibiotic|infection"],
     "dosage": "1 capsule", "frequency": "1-1-1", "durationDays": 5, "quantity": 15, "route": "oral", "instructions": "After food"},
    {"key": "azithromycin", "name": "Azithromycin 500 mg Tablet", "match": ["azithromycin"], "triggers": [r"azithromycin"],
     "dosage": "1 tablet", "frequency": "1-0-0", "durationDays": 3, "quantity": 3, "route": "oral", "instructions": "Before food"},
    {"key": "ibuprofen", "name": "Ibuprofen 400 mg Tablet", "match": ["ibuprofen"], "triggers": [r"ibuprofen"],
     "dosage": "1 tablet", "frequency": "1-0-1", "durationDays": 3, "quantity": 6, "route": "oral", "instructions": "After food"},
    {"key": "ondansetron", "name": "Ondansetron 4 mg Tablet", "match": ["ondansetron"], "triggers": [r"ondansetron|vomit|nausea"],
     "dosage": "1 tablet", "frequency": "SOS", "durationDays": 2, "quantity": 4, "route": "oral", "instructions": "When nauseous"},
    {"key": "ors", "name": "ORS Sachet", "match": ["ors", "oral rehydration"], "triggers": [r"\bors\b|diarrh|dehydrat|loose stool"],
     "dosage": "1 sachet in 1 L water", "frequency": "As needed", "durationDays": 3, "quantity": 6, "route": "oral", "instructions": "Sip frequently"},
    {"key": "metformin", "name": "Metformin 500 mg Tablet", "match": ["metformin"], "triggers": [r"metformin"],
     "dosage": "1 tablet", "frequency": "1-0-1", "durationDays": 30, "quantity": 60, "route": "oral", "instructions": "After food"},
    {"key": "amlodipine", "name": "Amlodipine 5 mg Tablet", "match": ["amlodipine"], "triggers": [r"amlodipine"],
     "dosage": "1 tablet", "frequency": "1-0-0", "durationDays": 30, "quantity": 30, "route": "oral", "instructions": "Morning"},
]

DEFAULT_VITALS = {"bpSystolic": 124, "bpDiastolic": 80, "pulseRate": 84, "temperatureF": 98.6, "spo2": 98, "weightKg": 68.0}


def _text(s: ScenarioInput) -> str:
    return " ".join([s.description, s.expected_workflow, s.special_instructions]).lower()


def _has(text: str, pattern: str) -> bool:
    return re.search(pattern, text) is not None


def extract_vitals(s: ScenarioInput) -> dict[str, Any]:
    text = (s.description + " " + s.special_instructions + " " + s.symptoms).lower()
    v = dict(DEFAULT_VITALS)
    if _has(text, r"fever|febrile"):
        v["temperatureF"] = 101.2
        v["pulseRate"] = 96
    if m := re.search(r"\b(?:bp|blood pressure)\D{0,12}(\d{2,3})\s*/\s*(\d{2,3})", text):
        v["bpSystolic"], v["bpDiastolic"] = int(m.group(1)), int(m.group(2))
    if m := re.search(r"(?:temp(?:erature)?)\D{0,12}(\d{2,3}(?:\.\d)?)", text):
        val = float(m.group(1))
        v["temperatureF"] = round(val * 9 / 5 + 32, 1) if val < 45 else val
    if m := re.search(r"(?:pulse|heart rate|hr)\D{0,8}(\d{2,3})", text):
        v["pulseRate"] = int(m.group(1))
    if m := re.search(r"spo2\D{0,8}(\d{2,3})", text):
        v["spo2"] = int(m.group(1))
    if m := re.search(r"weight\D{0,8}(\d{2,3}(?:\.\d)?)", text):
        v["weightKg"] = float(m.group(1))
    v["chiefComplaint"] = (s.symptoms or "Not specified")[:500]
    return v


def extract_lab_tests(s: ScenarioInput) -> list[dict[str, Any]]:
    text = _text(s) + " " + s.symptoms.lower()
    found = [dict(t) for t in LAB_TESTS if any(_has(text, p) for p in t["triggers"])]
    # "a laboratory test" with nothing specific: approved default rule -> CBC.
    if not found and _has(_text(s), r"lab|laborator|blood test|\btest"):
        found = [dict(LAB_TESTS[0])]
    for t in found:
        t.pop("triggers", None)
    return found


def extract_imaging(s: ScenarioInput) -> list[dict[str, Any]]:
    text = _text(s)
    out = [dict(i) for i in IMAGING if any(_has(text, p) for p in i["triggers"])]
    for i in out:
        i.pop("triggers", None)
    return out


def extract_medicines(s: ScenarioInput) -> list[dict[str, Any]]:
    text = _text(s)
    explicit = [dict(m) for m in MEDICINES if _has(text, m["key"])]
    meds = explicit or [dict(m) for m in MEDICINES if any(_has(text + " " + s.symptoms.lower(), p) for p in m["triggers"])]
    if not meds:
        meds = [dict(MEDICINES[0])]
    for m in meds:
        m.pop("triggers", None)
    return meds[:4]


def extract_diagnosis(s: ScenarioInput) -> str:
    raw = s.description + " " + s.special_instructions
    if m := re.search(r"diagnos(?:is|e)\s*(?:of|:|as|is)?\s*([^.;\n]{3,120})", raw, re.IGNORECASE):
        cand = m.group(1).strip()
        if not re.match(r"(?i)information|based|according", cand):
            return f"{cand} (simulated)"
    return f"{(s.symptoms or 'Symptoms')[:100]} under evaluation (simulated test diagnosis)"


def select_step_types(s: ScenarioInput) -> tuple[list[str], list[str]]:
    """Return (ordered step types, notes explaining each rule that fired)."""
    t = _text(s)
    notes: list[str] = []
    blank = not t.strip()
    emergency = s.patient_type == "Emergency" or s.arrival_type == "Emergency simulation"
    ipd = s.patient_type == "IPD" or _has(t, r"\badmit|admission|\bward\b|\bbed\b")
    doctor = blank or _has(t, r"doctor|physician|consult|dr\.|specialist|review")
    nurse = _has(t, r"nurse|nursing|vital")
    lab = bool(extract_lab_tests(s)) and _has(t, r"lab|laborator|test|blood|cbc|sample")
    imaging = bool(extract_imaging(s))
    review = _has(t, r"review(?:s|ed)? (?:the )?(?:simulated )?(?:lab |laboratory )?result")
    rx = _has(t, r"prescri|pharmac|medicine|medication|drug|dispens")
    pharmacy = _has(t, r"pharmac|dispens")
    billing = blank or _has(t, r"bill|invoice")
    payment = _has(t, r"\bpay|payment|paid|settle")
    discharge = _has(t, r"discharg")
    leave = blank or not ipd or discharge or _has(t, r"leave|leaves|exit|go(?:es)? home")
    lookup = bool(s.existing_patient_id.strip()) or _has(t, r"search|existing patient|already registered")

    steps = ["PATIENT_ARRIVAL"]
    if lookup:
        steps.append("RECEPTION_LOOKUP")
        notes.append("Receptionist searches first (existing patient ID supplied or search requested).")
    if not s.existing_patient_id.strip():
        steps.append("PATIENT_REGISTRATION")
    if emergency:
        steps.append("EMERGENCY_TRIAGE")
        notes.append("Emergency arrival: triage case created instead of an OP check-in.")
    else:
        steps.append("VISIT_CHECKIN")
    if nurse and not emergency:
        steps.append("NURSING_VITALS")
    if doctor:
        if not emergency:
            steps.append("DOCTOR_QUEUE")
        steps.append("CONSULTATION")
    if lab:
        steps.append("LAB_ORDER")
    if imaging:
        steps.append("IMAGING_ORDER")
    if lab:
        steps += ["LAB_SAMPLE", "LAB_RESULT"]
    if imaging:
        steps.append("IMAGING_STUDY")
    if lab and (review or doctor):
        steps.append("DOCTOR_REVIEW")
        if not review:
            notes.append("Rule: results of tests the doctor ordered are reviewed by that doctor.")
    if ipd:
        steps.append("WARD_ADMISSION")
        if _has(t, r"observ|monitor|vital"):
            steps.append("NURSING_OBSERVATION")
    if rx:
        steps.append("PRESCRIPTION")
    elif doctor and not emergency:
        steps.append("COMPLETE_CONSULTATION")
        notes.append("Rule: an OP visit is closed by the doctor when no prescription is written.")
    if pharmacy and rx:
        steps.append("PHARMACY_DISPENSE")
    if ipd and discharge:
        steps.append("DISCHARGE")
    if billing:
        steps.append("BILLING_INVOICE")
        if payment:
            steps.append("PAYMENT")
    if not ipd and discharge:
        steps.append("DISCHARGE")
    if leave:
        steps.append("PATIENT_EXIT")
    if blank:
        notes.append("No scenario text: the minimal default OPD workflow was used.")
    return steps, notes


def build_params(s: ScenarioInput, labs: list | None = None, meds: list | None = None, imaging: list | None = None,
                 vitals: dict | None = None, diagnosis: str | None = None, notes_text: str | None = None) -> dict[str, dict[str, Any]]:
    """Per-step-type parameters (all editable in the preview)."""
    labs = labs if labs is not None else extract_lab_tests(s)
    meds = meds if meds is not None else extract_medicines(s)
    imaging = imaging if imaging is not None else extract_imaging(s)
    vitals = vitals or extract_vitals(s)
    diagnosis = diagnosis or extract_diagnosis(s)
    first, _, last = s.patient_name.strip().partition(" ")
    severity_triage = {"Critical": "red", "High": "red", "Moderate": "yellow", "Low": "green"}[s.severity]
    return {
        "RECEPTION_LOOKUP": {"query": s.existing_patient_id.strip() or s.patient_name.strip()},
        "PATIENT_REGISTRATION": {"firstName": first or "Test", "lastName": last or "Patient", "gender": s.gender, "ageYears": s.age},
        "OP_REGISTER_CHECKIN": {"vitals": vitals},
        "VISIT_CHECKIN": {"department": s.department, "natureOfVisit": {"Walk-in": "OP consultation", "Scheduled appointment": "Scheduled appointment",
                          "Referral": "Referral", "Emergency simulation": "Emergency"}[s.arrival_type],
                          "purposeOfVisit": (s.symptoms or "Consultation")[:255]},
        "EMERGENCY_TRIAGE": {"triageCategory": severity_triage, "chiefComplaint": s.symptoms or "Emergency presentation",
                             "pulseBpm": vitals.get("pulseRate"), "systolicBp": vitals.get("bpSystolic"), "diastolicBp": vitals.get("bpDiastolic"), "spo2Percent": vitals.get("spo2")},
        "NURSING_VITALS": {"vitals": vitals},
        "CONSULTATION": {"complaints": s.symptoms, "examination": notes_text or "Simulated examination notes from scenario.",
                         "assessment": diagnosis, "plan": "As per test scenario"},
        "LAB_ORDER": {"tests": [{"name": t["name"], "match": t["match"], "priority": "urgent" if s.severity in {"High", "Critical"} else "routine"} for t in labs]},
        "LAB_SAMPLE": {},
        "LAB_RESULT": {"results": [{"name": t["name"], "match": t["match"], "result_value": t["result_value"], "unit": t.get("unit", ""),
                                    "reference_range": t.get("reference_range", "")} for t in labs]},
        "IMAGING_ORDER": {"studies": [{"match": i["match"], "study_name": i["study_name"]} for i in imaging]},
        "PRESCRIPTION": {"diagnosis": diagnosis, "advice": "Synthetic test advice. Plenty of fluids.",
                         "medicines": [{k: m[k] for k in ("name", "match", "dosage", "frequency", "durationDays", "quantity", "route", "instructions")} for m in meds]},
        "BILLING_INVOICE": {"consultation_fee": 500, "include_ordered_tests": True},
        "PAYMENT": {"method": "cash"},
        "WARD_ADMISSION": {"reason": s.symptoms or "Inpatient admission (simulation)"},
        "NURSING_OBSERVATION": {"temperatureC": round((float(vitals.get("temperatureF", 98.6)) - 32) * 5 / 9, 1), "pulseBpm": vitals.get("pulseRate"),
                                "systolicBp": vitals.get("bpSystolic"), "diastolicBp": vitals.get("bpDiastolic"), "spo2Percent": vitals.get("spo2"),
                                "notes": "Simulated nursing observation"},
        "DISCHARGE": {"dischargeSummary": "Simulated discharge per test scenario.", "dischargeDiagnosis": diagnosis},
    }
