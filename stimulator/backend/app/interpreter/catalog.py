"""Step-type catalog and staff ROLE definitions.

The hospital starts with only the Super Admin. Staff are hired (with the tester's approval) as roles are
needed; workflow steps therefore reference a ROLE ("@receptionist"), resolved to a hired person at run time.
"""
from __future__ import annotations

from typing import Any

SUPER_ADMIN_ID = "SA001"
PATIENT_PREFIX = "P"

# role -> definition. `stations` are rooms (first free one is used), `hms_role` keywords match an HMS role,
# `department` keywords match an HMS department.
ROLE_DEFS: dict[str, dict[str, Any]] = {
    "receptionist": {"label": "Receptionist", "stations": ["reception"], "color": "#f59e0b", "gender": "female",
                     "names": ["Rita Sharma", "Kavya Nair", "Meera Iyer"], "hms_role": ["recept", "front", "registration"],
                     "department": ["front", "reception", "admin", "general"],
                     "permissions": ["RECEPTION_LOOKUP", "PATIENT_REGISTRATION", "VISIT_CHECKIN", "OP_REGISTER_CHECKIN"]},
    "doctor": {"label": "Doctor", "stations": ["consult1", "consult2"], "color": "#2563eb", "gender": "male", "doctor": True,
               "names": ["Dr. Arun Kumar", "Dr. Meena Rao", "Dr. Farhan Ali"], "hms_role": ["doctor", "consult", "physician"],
               "department": ["general medicine", "medicine", "general"],
               "permissions": ["DOCTOR_QUEUE", "CONSULTATION", "LAB_ORDER", "IMAGING_ORDER", "DOCTOR_REVIEW", "PRESCRIPTION",
                               "COMPLETE_CONSULTATION", "DISCHARGE"]},
    "emergency": {"label": "Emergency Doctor", "stations": ["emergency"], "color": "#dc2626", "gender": "male", "doctor": True,
                  "names": ["Dr. Vikram Shah", "Dr. Leela Menon"], "hms_role": ["emergency", "casualty", "doctor"],
                  "department": ["emergency", "casualty", "general"],
                  "permissions": ["EMERGENCY_TRIAGE", "CONSULTATION", "LAB_ORDER", "IMAGING_ORDER", "DOCTOR_REVIEW", "PRESCRIPTION",
                                  "COMPLETE_CONSULTATION"]},
    "nurse": {"label": "Nurse", "stations": ["nursing"], "color": "#db2777", "gender": "female",
              "names": ["Priya Thomas", "Anjali Das"], "hms_role": ["nurse", "nursing"], "department": ["nursing", "general"],
              "permissions": ["NURSING_VITALS"]},
    "lab": {"label": "Lab Technician", "stations": ["lab"], "color": "#0d9488", "gender": "male",
            "names": ["Kiran Patel", "Suresh Babu"], "hms_role": ["lab", "laborator", "patholog"], "department": ["lab", "patholog"],
            "permissions": ["LAB_SAMPLE", "LAB_RESULT"]},
    "radiology": {"label": "Radiographer", "stations": ["radiology"], "color": "#7c3aed", "gender": "male",
                  "names": ["Sam Joseph"], "hms_role": ["radiolog", "radiographer", "imaging"], "department": ["radiolog", "imaging"],
                  "permissions": ["IMAGING_STUDY"]},
    "pharmacist": {"label": "Pharmacist", "stations": ["pharmacy"], "color": "#16a34a", "gender": "female",
                   "names": ["Anu Varghese", "Divya Raj"], "hms_role": ["pharmac"], "department": ["pharmac"],
                   "permissions": ["PHARMACY_DISPENSE"]},
    "billing": {"label": "Billing Executive", "stations": ["billing"], "color": "#b45309", "gender": "male",
                "names": ["Ravi Menon", "Ajay Singh"], "hms_role": ["billing", "cashier", "account"], "department": ["billing", "account", "finance"],
                "permissions": ["BILLING_INVOICE", "PAYMENT"]},
    "ward": {"label": "Ward Nurse", "stations": ["ward"], "color": "#0891b2", "gender": "female",
             "names": ["Joy Mathew", "Sneha Pillai"], "hms_role": ["ward", "nurse", "nursing", "inpatient"], "department": ["ward", "inpatient", "nursing"],
             "permissions": ["WARD_ADMISSION", "NURSING_OBSERVATION", "DISCHARGE"]},
}
SUPER_ADMIN = {"id": SUPER_ADMIN_ID, "name": "Super Admin", "role": "superadmin", "room": "admin", "color": "#111827", "gender": "male",
               "permissions": ["HIRE_STAFF"]}

# ----------------------------------------------------------------- step catalog
# location: a room id, "@doctor" (the assigned doctor's room), "@patient" (walk to the patient)
STEP_TYPES: dict[str, dict[str, Any]] = {
    "PATIENT_ARRIVAL": {"title": "Patient arrival", "role": "patient", "location": "entrance", "patient_location": "entrance",
                        "requires": [], "provides": ["hms_online"], "operations": ["GET /health"],
                        "expected": "Patient enters the hospital; HMS reachable", "validations": ["HMS health endpoint answers 200"]},
    "RECEPTION_LOOKUP": {"title": "Search existing patient", "role": "receptionist", "location": "reception", "patient_location": "reception",
                         "requires": [], "provides": ["lookup_done"], "operations": ["GET /api/patients/search?q=…"],
                         "expected": "Search answers 200; existing record found when an ID was supplied",
                         "validations": ["Search API returns 200", "Supplied patient ID resolves to a record (if given)"]},
    "PATIENT_REGISTRATION": {"title": "Register patient", "role": "receptionist", "location": "reception", "patient_location": "reception",
                             "requires": [], "provides": ["patient_id"], "operations": ["POST /api/patients", "GET /api/patients/{id}"],
                             "expected": "Patient record created (201) with a UHID",
                             "validations": ["POST returns 201", "UHID (mrdNumber) present", "Record readable with matching name"]},
    "OP_REGISTER_CHECKIN": {"title": "OP registration & check-in (front desk screen)", "role": "receptionist", "location": "reception",
                            "patient_location": "reception", "requires": [], "provides": ["patient_id", "visit_id", "doctor_id"],
                            "operations": ["SCREEN OPD Queue › Register new OP patient", "SCREEN OP Checkin (consultant, complaint, vitals)",
                                           "GET /api/patients/search (verify)", "GET /api/visits/doctor-queue (verify)"],
                            "expected": "Patient registered with a UHID and in the chosen doctor's queue with complaint & vitals",
                            "validations": ["UHID shown on screen", "Patient exists in Medora", "Patient in the doctor's queue", "Vitals saved"]},
    "VISIT_CHECKIN": {"title": "Create OP visit / check-in", "role": "receptionist", "location": "reception", "patient_location": "reception",
                      "requires": ["patient_id"], "provides": ["visit_id", "doctor_id"],
                      "operations": ["GET /api/doctors", "POST /api/visits/checkin", "GET /api/visits/{id}"],
                      "expected": "Visit created (201) and patient waiting in doctor queue",
                      "validations": ["Check-in returns 201", "Token number assigned", "queueState = waiting"]},
    "EMERGENCY_TRIAGE": {"title": "Emergency triage", "role": "emergency", "location": "emergency", "patient_location": "emergency",
                         "requires": ["patient_id"], "provides": ["emergency_case_id"], "operations": ["POST /api/emergency/cases"],
                         "expected": "Emergency case created (201) with triage category", "validations": ["POST returns 201", "Triage category saved"]},
    "NURSING_VITALS": {"title": "Record vital signs", "role": "nurse", "location": "@patient", "patient_location": None,
                       "requires": ["visit_id"], "provides": ["vitals_recorded"],
                       "operations": ["PATCH /api/visits/{id}/vitals", "GET /api/visits/{id}"], "expected": "Vitals saved on the visit",
                       "validations": ["PATCH returns 200", "Saved vitals read back equal to the values sent"]},
    "DOCTOR_QUEUE": {"title": "Doctor calls patient from queue", "role": "doctor", "location": "@doctor", "patient_location": "@doctor",
                     "requires": ["visit_id", "doctor_id"], "provides": ["in_consultation"], "operations": ["GET /api/visits/doctor-queue?doctorId=…"],
                     "expected": "Patient's visit appears in the assigned doctor's queue", "validations": ["Queue API returns 200", "Visit present in queue"]},
    "CONSULTATION": {"title": "Consultation", "role": "doctor", "location": "@doctor", "patient_location": "@doctor",
                     "requires": ["patient_id"], "provides": ["encounter_id"],
                     "operations": ["POST /api/clinical/encounters", "GET /api/clinical/patients/{id}/encounters"],
                     "expected": "Clinical encounter saved (201) with scenario notes", "validations": ["POST returns 201", "Encounter listed for the patient"]},
    "LAB_ORDER": {"title": "Order laboratory tests", "role": "doctor", "location": "@doctor", "patient_location": None,
                  "requires": ["patient_id"], "provides": ["lab_order_ids"],
                  "operations": ["GET /api/laboratory/tests", "POST /api/laboratory/orders", "GET /api/laboratory/orders?patientId=…"],
                  "expected": "One lab order per requested test, status 'ordered'",
                  "validations": ["Every requested test exists in the HMS catalog", "Each order returns 201", "Orders listed for the patient"]},
    "IMAGING_ORDER": {"title": "Order imaging study", "role": "doctor", "location": "@doctor", "patient_location": None,
                      "requires": ["patient_id"], "provides": ["radiology_order_ids"],
                      "operations": ["GET /api/radiology/modalities", "POST /api/radiology/orders"],
                      "expected": "Radiology order created (201)", "validations": ["Requested modality exists", "Order returns 201"]},
    "LAB_SAMPLE": {"title": "Collect lab sample", "role": "lab", "location": "lab", "patient_location": "lab",
                   "requires": ["lab_order_ids"], "provides": ["samples_collected"], "operations": ["PATCH /api/laboratory/orders/{id}/collect"],
                   "expected": "Sample status becomes 'collected'", "validations": ["PATCH returns 200 per order", "status = collected"]},
    "LAB_RESULT": {"title": "Process sample & upload result", "role": "lab", "location": "lab", "patient_location": None,
                   "requires": ["lab_order_ids"], "provides": ["lab_results"],
                   "operations": ["PATCH /api/laboratory/orders/{id}/result", "POST /api/laboratory/orders/{id}/verify", "GET /api/laboratory/orders?patientId=…"],
                   "expected": "Predefined result saved and verified",
                   "validations": ["Result PATCH returns 200", "Verify returns 200", "Stored result equals predefined value"]},
    "IMAGING_STUDY": {"title": "Perform imaging study", "role": "radiology", "location": "radiology", "patient_location": "radiology",
                      "requires": ["radiology_order_ids"], "provides": ["imaging_done"], "operations": ["GET /api/radiology/orders?patientId=…"],
                      "expected": "Radiology order visible on the radiology worklist", "validations": ["Order listed for the patient"]},
    "DOCTOR_REVIEW": {"title": "Doctor reviews results", "role": "doctor", "location": "@doctor", "patient_location": "@doctor",
                      "requires": ["lab_order_ids"], "provides": ["results_reviewed"], "operations": ["GET /api/laboratory/orders?patientId=…"],
                      "expected": "All ordered results available to the doctor",
                      "validations": ["Every order has a result value", "Every order verified/completed"]},
    "PRESCRIPTION": {"title": "Write prescription", "role": "doctor", "location": "@doctor", "patient_location": "@doctor",
                     "requires": ["patient_id"], "provides": ["rx_id"],
                     "operations": ["GET /api/pharmacy/medications", "POST /api/op-prescriptions", "GET /api/visits/{id}"],
                     "expected": "Prescription saved (201) with RX number; consultation completed",
                     "validations": ["All medicines found in catalog", "POST returns 201", "RX number present", "Item count matches", "Visit checked out"]},
    "COMPLETE_CONSULTATION": {"title": "Complete consultation (no prescription)", "role": "doctor", "location": "@doctor", "patient_location": "@doctor",
                              "requires": ["visit_id"], "provides": ["visit_closed"], "operations": ["POST /api/visits/{id}/complete-consultation"],
                              "expected": "Visit checked out", "validations": ["POST returns 200", "queueState = checked_out"]},
    "PHARMACY_DISPENSE": {"title": "Dispense medicines", "role": "pharmacist", "location": "pharmacy", "patient_location": "pharmacy",
                          "requires": ["rx_id"], "provides": ["dispensed"],
                          "operations": ["GET /api/pharmacy/prescriptions/pending-dispense", "POST /api/pharmacy/inventory/dispense-prescriptions",
                                         "GET /api/pharmacy/inventory/dispenses?patientId=…"],
                          "expected": "Every prescribed line dispensed; stock decremented",
                          "validations": ["Prescription lines pending for the patient", "Dispense returns 201", "Dispense records exist"]},
    "BILLING_INVOICE": {"title": "Generate invoice", "role": "billing", "location": "billing", "patient_location": "billing",
                        "requires": ["patient_id"], "provides": ["invoice_id"],
                        "operations": ["GET /api/visits/{id}/ordered-tests", "POST /api/billing/invoices", "GET /api/billing/invoices?patientId=…"],
                        "expected": "Invoice created (201) with consultation + test charges",
                        "validations": ["POST returns 201", "Invoice total equals sum of lines", "Invoice listed for patient"]},
    "PAYMENT": {"title": "Record payment", "role": "billing", "location": "billing", "patient_location": "billing",
                "requires": ["invoice_id"], "provides": ["paid"], "operations": ["POST /api/billing/invoices/{id}/payments"],
                "expected": "Invoice paid in full", "validations": ["POST returns 200", "Invoice status = paid"]},
    "WARD_ADMISSION": {"title": "Admit to ward / assign bed", "role": "ward", "location": "ward", "patient_location": "ward",
                       "requires": ["patient_id"], "provides": ["admission_id"],
                       "operations": ["GET /api/inpatient/beds", "POST /api/inpatient/admissions", "GET /api/inpatient/admissions?patientId=…"],
                       "expected": "Available bed assigned; admission created (201)",
                       "validations": ["An available bed exists", "POST returns 201", "Admission listed as admitted"]},
    "NURSING_OBSERVATION": {"title": "Inpatient nursing observation", "role": "ward", "location": "@patient", "patient_location": None,
                            "requires": ["admission_id"], "provides": ["observation_recorded"],
                            "operations": ["POST /api/inpatient/admissions/{id}/observations"], "expected": "Observation saved (201)",
                            "validations": ["POST returns 201"]},
    "DISCHARGE": {"title": "Discharge", "role": "ward", "location": "@patient", "patient_location": None,
                  "requires": ["patient_id"], "provides": ["discharged"],
                  "operations": ["PATCH /api/inpatient/admissions/{id}/discharge (IPD)", "GET /api/visits/{id} (OPD)"],
                  "expected": "IPD: admission discharged. OPD: visit is checked out", "validations": ["Discharge saved / visit closed"]},
    "PATIENT_EXIT": {"title": "Patient leaves hospital", "role": "patient", "location": "outside", "patient_location": "outside",
                     "requires": [], "provides": [], "operations": [], "expected": "Patient walks out (movement only — no HMS operation)",
                     "validations": ["Patient reached the exit"]},
}
# Hiring is executed by the Super Admin inside a journey when a role has nobody on staff.
HIRE_OPERATIONS = ["GET /api/roles", "GET /api/departments/active", "POST /api/doctors (doctors)", "POST /api/users", "POST /api/auth/login (new account)"]


def adapt_for_screens(step_types: list[str]) -> list[str]:
    """Medora's real front desk registers and checks in on one screen, with complaint & vitals taken at reception."""
    out: list[str] = []
    for t in step_types:
        if t in {"PATIENT_REGISTRATION", "VISIT_CHECKIN"}:
            if "OP_REGISTER_CHECKIN" not in out:
                out.append("OP_REGISTER_CHECKIN")
        elif t != "NURSING_VITALS":
            out.append(t)
    return out


def role_for(step_type: str, patient_type: str) -> str:
    role = STEP_TYPES[step_type]["role"]
    if role == "doctor" and patient_type == "Emergency":
        return "emergency"
    return role


def agent_for(step_type: str, department: str, patient_type: str) -> str:
    """Workflow steps reference roles (resolved to a hired person when the step runs)."""
    role = role_for(step_type, patient_type)
    return "@patient" if role == "patient" else f"@{role}"


def role_permits(role: str, step_type: str) -> bool:
    return role in ROLE_DEFS and step_type in ROLE_DEFS[role]["permissions"]


def catalog_for_prompt() -> str:
    return "\n".join(f"- {k}: {m['title']}. Needs {m['requires'] or 'nothing'}; HMS ops: {', '.join(m['operations']) or 'none'}"
                     for k, m in STEP_TYPES.items())
