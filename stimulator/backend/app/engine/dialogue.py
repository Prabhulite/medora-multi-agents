"""Real-life conversations between staff and patients, and the documents patients receive.

Human-brain agents use these scripts. What the patient *says* comes from their profile, and the receptionist
registers exactly what the patient told them. Documents are built only from data the HMS returned (UHID, token,
RX number, verified results, invoice number/total) — never invented.
"""
from __future__ import annotations

import hashlib
from typing import Any

from ..models import Document, ScenarioInput

STREETS = ["MG Road", "Anna Nagar 2nd Street", "Gandhi Bazaar", "Park Avenue", "Lake View Road", "Temple Street"]
CITIES = ["Chennai", "Bengaluru", "Kochi", "Coimbatore", "Madurai"]
JOBS = ["school teacher", "software engineer", "shop owner", "farmer", "driver", "retired", "student", "accountant"]


def _h(s: str, n: int) -> int:
    return int(hashlib.md5(s.encode()).hexdigest(), 16) % n


def complete_profile(s: ScenarioInput) -> ScenarioInput:
    """Fill blank life details with stable synthetic values (same name -> same values)."""
    key = s.patient_name or "patient"
    first = (s.patient_name.split() or ["Patient"])[0]
    upd: dict[str, Any] = {}
    if not s.phone:
        upd["phone"] = "9" + str(int(hashlib.md5(key.encode()).hexdigest(), 16))[:9]
    if not s.address:
        upd["address"] = f"{_h(key, 180) + 1}, {STREETS[_h(key + 's', len(STREETS))]}, {CITIES[_h(key + 'c', len(CITIES))]}"
    if not s.occupation:
        upd["occupation"] = "student" if s.age < 20 else "retired" if s.age > 62 else JOBS[_h(key + 'j', len(JOBS))]
    if not s.emergency_contact:
        upd["emergency_contact"] = f"{['Lakshmi', 'Ramesh', 'Anita', 'Suresh'][_h(key + 'e', 4)]} (family) 98{_h(key, 10**8):08d}"
    if not s.allergies:
        upd["allergies"] = "None known"
    if not s.blood_group:
        upd["blood_group"] = ["O+", "B+", "A+", "AB+", "O-"][_h(key + 'b', 5)]
    if not s.symptom_duration:
        upd["symptom_duration"] = ["since yesterday", "about two days", "three days now", "almost a week"][_h(key + 'd', 4)]
    return s.model_copy(update=upd) if upd else s


# A line is (speaker, text). speaker: "staff" | "patient". Text is formatted with the variables below.
def before_step(step_type: str, s: ScenarioInput, ctx: dict[str, Any], step_params: dict[str, Any], staff_name: str) -> list[tuple[str, str]]:
    first = (s.patient_name.split() or ["there"])[0]
    staff_first = staff_name.replace("Dr. ", "Dr. ").split(" (")[0]
    tests = ", ".join(t.get("name", "") for t in step_params.get("tests", [])) or "a blood test"
    meds = step_params.get("medicines", [])
    if step_type == "RECEPTION_LOOKUP":
        return [("staff", "Welcome! Have you visited us before?"),
                ("patient", f"Yes, my patient ID is {s.existing_patient_id}." if s.existing_patient_id else "No, this is my first time."),
                ("staff", "Let me search our records.")]
    if step_type == "PATIENT_REGISTRATION":
        return [("staff", f"Good day! Welcome to the hospital. I'm {staff_first}. Let's get you registered."),
                ("staff", "May I have your full name, please?"), ("patient", f"{s.patient_name}."),
                ("staff", "And your age?"), ("patient", f"I'm {s.age}."),
                ("staff", "Your mobile number?"), ("patient", f"It's {s.phone}."),
                ("staff", "And your home address?"), ("patient", f"{s.address}."),
                ("staff", "Thank you. Creating your record in the system now…")]
    if step_type == "OP_REGISTER_CHECKIN":
        v = step_params.get("vitals", {})
        return (before_step("PATIENT_REGISTRATION", s, ctx, step_params, staff_name)[:-1]
                + [("staff", "And your area and pincode?"), ("patient", f"{s.address.split(',')[-1].strip()}.")]
                + before_step("VISIT_CHECKIN", s, ctx, step_params, staff_name)
                + [("staff", f"Let me check your BP and temperature for the doctor… {v.get('bpSystolic')}/{v.get('bpDiastolic')}, "
                             f"{v.get('temperatureF')}°F."),
                   ("staff", "Entering everything in Medora now…")])
    if step_type == "VISIT_CHECKIN":
        return [("staff", "What brings you in today?"), ("patient", f"{s.symptoms or 'I am not feeling well'} — {s.symptom_duration}."),
                ("staff", "Do you have an appointment?"),
                ("patient", "Yes, I booked one." if s.appointment_status == "Booked" else "No, I just walked in."),
                ("staff", f"No problem. I'll book you with our {s.department} doctor.")]
    if step_type == "EMERGENCY_TRIAGE":
        return [("staff", f"I'm {staff_first}. Stay with me — where does it hurt?"), ("patient", f"{s.symptoms or 'It hurts a lot'}…"),
                ("staff", "On a scale of 1 to 10, how bad is it?"), ("patient", "About an eight."),
                ("staff", "Okay, we're triaging you right now.")]
    if step_type == "NURSING_VITALS":
        v = step_params.get("vitals", {})
        return [("staff", f"Hello {first}, I'm {staff_first}. I need to check your vitals."),
                ("staff", "Please roll up your sleeve for the BP cuff."), ("patient", "Sure."),
                ("staff", f"BP {v.get('bpSystolic')}/{v.get('bpDiastolic')}, pulse {v.get('pulseRate')}, temperature {v.get('temperatureF')}°F. Noting it down.")]
    if step_type == "DOCTOR_QUEUE":
        return [("staff", f"Token {ctx.get('token', '')} — {s.patient_name}? Please come in.")]
    if step_type == "CONSULTATION":
        return [("staff", f"Hello {first}, I'm {staff_first}. What seems to be the problem?"), ("patient", s.symptoms or "I don't feel well."),
                ("staff", "How long have you had this?"), ("patient", f"{s.symptom_duration.capitalize()}."),
                ("staff", "Any other illnesses or regular medicines?"), ("patient", "No, nothing regular."),
                ("staff", "Alright, let me examine you. Deep breath in… and out.")]
    if step_type == "LAB_ORDER":
        return [("staff", f"I'd like a few tests to be sure: {tests}."), ("patient", "Okay, doctor.")]
    if step_type == "IMAGING_ORDER":
        studies = ", ".join(x.get("study_name", "") for x in step_params.get("studies", []))
        return [("staff", f"We'll also do imaging: {studies}.")]
    if step_type == "LAB_SAMPLE":
        return [("staff", f"Hi {first}, I'll draw a blood sample. Small pinch!"), ("patient", "Ouch… okay."),
                ("staff", "All done. Results will go straight to your doctor.")]
    if step_type == "LAB_RESULT":
        return [("staff", "Running the sample through the analyser…")]
    if step_type == "IMAGING_STUDY":
        return [("staff", "Please stand still for the scan… hold your breath."), ("patient", "Okay.")]
    if step_type == "DOCTOR_REVIEW":
        return [("staff", "Your reports are back. Let me go through them.")]
    if step_type == "PRESCRIPTION":
        names = ", ".join(m.get("name", "") for m in meds) or "some medicines"
        return [("staff", f"I'm prescribing {names}. Take them exactly as written."), ("patient", "Thank you, doctor.")]
    if step_type == "COMPLETE_CONSULTATION":
        return [("staff", "You don't need medicines right now. Rest well.")]
    if step_type == "PHARMACY_DISPENSE":
        return [("staff", "Prescription, please?"), ("patient", f"Here — {ctx.get('rx_number', 'my prescription')}."),
                ("staff", "Let me pack your medicines.")]
    if step_type == "BILLING_INVOICE":
        return [("staff", f"Hello {first}, I'm preparing your bill now.")]
    if step_type == "PAYMENT":
        return [("staff", f"Your total is ₹{ctx.get('invoice_total', 0):.2f}. How would you like to pay?"),
                ("patient", f"By {step_params.get('method', 'cash')}, please.")]
    if step_type == "WARD_ADMISSION":
        return [("staff", f"Hello {first}, we're admitting you for observation. Let me find you a bed.")]
    if step_type == "NURSING_OBSERVATION":
        return [("staff", "Just checking how you're doing — temperature and BP again."), ("patient", "I'm feeling a little better.")]
    if step_type == "DISCHARGE":
        return [("staff", "Good news — you're cleared to go home.")]
    if step_type == "PATIENT_EXIT":
        return [("patient", "Thank you, everyone. Goodbye!")]
    return []


def after_pass(step_type: str, s: ScenarioInput, ctx: dict[str, Any]) -> list[tuple[str, str]]:
    if step_type == "OP_REGISTER_CHECKIN":
        return [("staff", f"Done! Your UHID is {ctx.get('mrd')}. You're token {ctx.get('token')} with {ctx.get('doctor_name')} "
                          f"in {ctx.get('department', 'OPD')}. Please have a seat."), ("patient", "Thank you!")]
    if step_type == "PATIENT_REGISTRATION":
        return [("staff", f"You're registered. Your UHID is {ctx.get('mrd')} — here's your registration card.")]
    if step_type == "VISIT_CHECKIN":
        return [("staff", f"Your token is {ctx.get('token')} with {ctx.get('doctor_name')}. Please wait in the waiting area."), ("patient", "Thank you!")]
    if step_type == "LAB_ORDER":
        return [("staff", "Take this lab form to the laboratory.")]
    if step_type == "DOCTOR_REVIEW":
        res = "; ".join(f"{o['testName']}: {o.get('result', {}).get('value', '—')}" for o in ctx.get("lab_order_ids", []))
        return [("staff", f"Results: {res}.")]
    if step_type == "PRESCRIPTION":
        return [("staff", f"Here's your prescription, {ctx.get('rx_number')}. The pharmacy is down the corridor.")]
    if step_type == "PHARMACY_DISPENSE":
        return [("staff", "Here are your medicines and the dispense slip. Take them after food.")]
    if step_type == "BILLING_INVOICE":
        return [("staff", f"Invoice {ctx.get('invoice_number')} — total ₹{ctx.get('invoice_total', 0):.2f}.")]
    if step_type == "PAYMENT":
        return [("staff", "Payment received — here's your receipt. Get well soon!")]
    if step_type == "WARD_ADMISSION":
        return [("staff", f"Bed {ctx.get('bed')} is yours. This is your admission slip.")]
    if step_type == "DISCHARGE":
        return [("staff", "Here's your discharge summary. Take care!")]
    return []


def build_document(step_type: str, s: ScenarioInput, ctx: dict[str, Any], issuer_id: str, issuer_name: str, step_id: str) -> Document | None:
    base = {"issued_by": issuer_id, "issued_by_name": issuer_name, "step_id": step_id}
    if step_type == "PATIENT_REGISTRATION":
        return Document(type="registration", title="Patient Registration Card", icon="🪪", hms_ref=str(ctx.get("mrd")), **base,
                        fields={"UHID": str(ctx.get("mrd")), "Name": s.patient_name, "Age / Gender": f"{s.age} / {s.gender}",
                                "Mobile": f"{s.phone[:2]}******{s.phone[-2:]}" if len(s.phone) > 4 else "—",
                                "Address": s.address, "Reason for visit": s.symptoms})
    if step_type == "VISIT_CHECKIN":
        return Document(type="token", title="OP Token Slip", icon="🎫", hms_ref=f"Visit {ctx.get('visit_id')}", **base,
                        fields={"Token": str(ctx.get("token")), "Doctor": str(ctx.get("doctor_name")), "Department": s.department,
                                "Visit ID": str(ctx.get("visit_id")), "Complaint": s.symptoms})
    if step_type == "EMERGENCY_TRIAGE" and ctx.get("triage"):
        t = ctx["triage"]
        return Document(type="triage", title="Emergency Triage Tag", icon="🚨", hms_ref=str(t["case"]), **base,
                        fields={"Case": str(t["case"]), "Triage": t["category"].upper(), "Complaint": t["complaint"]})
    if step_type == "NURSING_VITALS" and ctx.get("vitals"):
        v = ctx["vitals"]
        return Document(type="vitals", title="Vitals Record", icon="🩺", hms_ref=f"Visit {ctx.get('visit_id')}", **base,
                        fields={"Blood pressure": f"{v.get('bpSystolic')}/{v.get('bpDiastolic')} mmHg", "Pulse": f"{v.get('pulseRate')} bpm",
                                "Temperature": f"{v.get('temperatureF')} °F", "SpO₂": f"{v.get('spo2')} %", "Weight": f"{v.get('weightKg')} kg"})
    if step_type == "CONSULTATION" and ctx.get("consult"):
        c = ctx["consult"]
        return Document(type="consultation", title="Consultation Note", icon="📝", hms_ref=f"Encounter {ctx.get('encounter_id')}", **base,
                        fields={"Complaints": str(c.get("complaints") or "—"), "Assessment": str(c.get("assessment") or "—"), "Plan": str(c.get("plan") or "—")})
    if step_type == "LAB_ORDER":
        orders = ctx.get("lab_order_ids", [])
        return Document(type="lab_request", title="Lab Requisition Form", icon="🧾", hms_ref=", ".join(str(o.get("orderNumber")) for o in orders), **base,
                        lines=[f"{o['testName']} — {o.get('orderNumber')}" for o in orders])
    if step_type == "LAB_RESULT":
        orders = ctx.get("lab_order_ids", [])
        return Document(type="lab_report", title="Laboratory Report (verified)", icon="🧪", hms_ref=", ".join(str(o.get("orderNumber")) for o in orders), **base,
                        lines=[f"{o['testName']}: {o.get('result', {}).get('value')} {o.get('result', {}).get('unit') or ''} "
                               f"(ref {o.get('result', {}).get('range') or '—'}) — {o.get('result', {}).get('status')}" for o in orders])
    if step_type == "IMAGING_ORDER":
        return Document(type="imaging_request", title="Imaging Request", icon="☢️", **base,
                        lines=[str(o.get("orderNumber") or o.get("id")) for o in ctx.get("radiology_order_ids", [])])
    if step_type == "PRESCRIPTION":
        return Document(type="prescription", title="Prescription", icon="💊", hms_ref=str(ctx.get("rx_number")), **base,
                        fields={"RX number": str(ctx.get("rx_number")), "Diagnosis": str(ctx.get("rx_diagnosis", ""))}, lines=ctx.get("rx_meds", []))
    if step_type == "PHARMACY_DISPENSE":
        return Document(type="dispense", title="Pharmacy Dispense Slip", icon="🛍️", hms_ref=str(ctx.get("rx_number")), **base,
                        fields={"Amount": f"₹{ctx.get('pharmacy_amount', 0):.2f}"} if ctx.get("pharmacy_amount") else {}, lines=ctx.get("dispensed_lines", []))
    if step_type == "BILLING_INVOICE":
        return Document(type="invoice", title="Invoice", icon="🧾", hms_ref=str(ctx.get("invoice_number")), **base,
                        fields={"Invoice no.": str(ctx.get("invoice_number")), "Total": f"₹{ctx.get('invoice_total', 0):.2f}", "Status": "Unpaid"},
                        lines=ctx.get("invoice_lines", []))
    if step_type == "PAYMENT" and ctx.get("payment"):
        return Document(type="receipt", title="Payment Receipt", icon="💳", hms_ref=str(ctx.get("invoice_number")), **base,
                        fields={"Invoice no.": str(ctx.get("invoice_number")), "Paid": f"₹{ctx['payment']['amount']:.2f}", "Method": ctx["payment"]["method"]})
    if step_type == "WARD_ADMISSION":
        return Document(type="admission", title="Admission Slip & Bed Tag", icon="🛏️", hms_ref=str(ctx.get("admission_id")), **base,
                        fields={"Admission": str(ctx.get("admission_id")), "Bed": str(ctx.get("bed"))})
    if step_type == "DISCHARGE":
        return Document(type="discharge", title="Discharge Summary" if ctx.get("admission_id") else "OP Discharge Note", icon="📋", **base,
                        fields={"Diagnosis": str(ctx.get("rx_diagnosis") or "—"), "Visit": str(ctx.get("visit_id") or ctx.get("admission_id"))})
    return None
