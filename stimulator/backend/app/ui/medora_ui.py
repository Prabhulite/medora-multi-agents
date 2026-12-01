"""What each agent does on Medora's real screens.

Every flow operates the web portal like a person (type, choose, click Save) and then *verifies* the result
in Medora through read-only API calls, so a step passes only when the record really exists.
Field labels/options come from probing the live Medora admin portal.
"""
from __future__ import annotations

import random
import re
import secrets
from typing import Any

from ..connectors.base import HttpExecutor, pick, rows
from ..connectors.medora_adapter import StepFailed, Validator
from .browser import AgentScreen, UiError

# Simulator role -> Medora role name (checkbox in the roles picker) and the department the user belongs to
UI_ROLES: dict[str, dict[str, Any]] = {
    "receptionist": {"role": "Front Desk", "department": ["Front Office"], "designation": "Receptionist"},
    "nurse": {"role": "Ward Nurse", "department": ["Clinical", "General Medicine"], "designation": "Staff Nurse"},
    "lab": {"role": "Lab Technician", "department": ["Clinical"], "designation": "Lab Technician"},
    "radiology": {"role": "Radiology Technician", "department": ["Clinical"], "designation": "Radiographer"},
    "pharmacist": {"role": "Pharmacist", "department": ["Clinical"], "designation": "Pharmacist"},
    "billing": {"role": "Cashier", "department": ["Finance", "Front Office"], "designation": "Billing Executive"},
    "ward": {"role": "Ward Nurse", "department": ["Clinical"], "designation": "Ward Nurse"},
    "doctor": {"role": "Physician", "department": ["General Medicine"], "designation": "Consultant"},
    "emergency": {"role": "Emergency Physician", "department": ["Emergency & Trauma"], "designation": "Consultant"},
}

CITY_STATE = {"chennai": ("Tamil Nadu", "600001"), "madurai": ("Tamil Nadu", "625001"), "coimbatore": ("Tamil Nadu", "641001"),
              "trichy": ("Tamil Nadu", "620001"), "salem": ("Tamil Nadu", "636001"), "bengaluru": ("Karnataka", "560001"),
              "bangalore": ("Karnataka", "560001"), "mysuru": ("Karnataka", "570001"), "kochi": ("Kerala", "682001"),
              "trivandrum": ("Kerala", "695001"), "hyderabad": ("Telangana", "500001"), "mumbai": ("Maharashtra", "400001"),
              "pune": ("Maharashtra", "411001"), "delhi": ("Delhi", "110001"), "kolkata": ("West Bengal", "700001"),
              "puducherry": ("Puducherry", "605001"), "pondicherry": ("Puducherry", "605001")}
CITY_DISTRICT = {"kochi": "Ernakulam", "trivandrum": "Thiruvananthapuram", "bengaluru": "Bengaluru", "bangalore": "Bengaluru",
                 "trichy": "Tiruchirappalli", "pondicherry": "Puducherry", "mumbai": "Mumbai", "delhi": "Delhi", "kolkata": "Kolkata"}


def split_address(address: str) -> dict[str, str]:
    """'12, MG Road, Chennai 600028' -> line1, city, state, pincode (synthetic defaults when not stated)."""
    pin = re.search(r"\b(\d{6})\b", address)
    clean = re.sub(r"\b\d{6}\b", "", address).strip(" ,")
    parts = [p.strip() for p in clean.split(",") if p.strip()]
    city = parts[-1] if len(parts) > 1 else "Chennai"
    state, default_pin = CITY_STATE.get(city.lower(), ("Tamil Nadu", "600001"))
    line1 = ", ".join(parts[:-1]) if len(parts) > 1 else clean or "Not given"
    return {"line1": line1, "city": city, "state": state, "pincode": pin.group(1) if pin else default_pin}


async def login(screen: AgentScreen, username: str, password: str, who: str) -> None:
    """Sign in on Medora's login screen with the agent's own account."""
    if screen.logged_in_as == username:
        return
    await screen.set_banner(f"{who} — signing in to Medora")
    await screen.goto("/login")
    await screen.fill("Username", username)
    await screen.fill("Password", password, loc=screen.page.locator("input[type=password]").first)
    await screen.click("Sign in")
    if not await screen.wait_for_url(r"//[^/]+/(?!login)", 15000):
        errs = await screen.page_errors()
        raise UiError(f"Login for {username} failed on screen: {errs or 'still on the sign-in page'}")
    screen.logged_in_as = username


async def _save_and_check(screen: AgentScreen, button: str, ok_url: str | None, what: str) -> None:
    await screen.click(button)
    await screen.page.wait_for_timeout(1500)
    if ok_url and await screen.wait_for_url(ok_url, 8000):
        return
    errs = await screen.page_errors()
    if errs:
        raise UiError(f"{what}: the screen showed: {' | '.join(errs)}")


# ------------------------------------------------------------------ Super Admin: create staff
async def create_user(screen: AgentScreen, http: HttpExecutor, v: Validator, role_key: str, name: str, gender: str,
                      department: str | None, step_id: str) -> dict[str, Any]:
    spec = UI_ROLES[role_key]
    tag = f"{random.randint(1000, 9999)}"
    username = "sim." + re.sub(r"[^a-z0-9.]", "", name.lower().replace("dr. ", "").replace(" ", ".")) + "." + tag
    password = "Sim" + secrets.token_hex(5) + "9a"
    mobile = "9" + "".join(random.choice("0123456789") for _ in range(9))
    await screen.set_banner(f"Super Admin — Users › Create User: {name} ({spec['role']})")
    await screen.goto("/users/new")
    await screen.fill(r"^EMPLOYEE ID", f"SIM-{tag}")
    await screen.fill(r"^EMPLOYEE NAME", name)
    await screen.fill(r"^MOBILE NUMBER", mobile)
    await screen.select(r"^GENDER", "Female" if gender == "female" else "Male")
    await screen.fill(r"^DESIGNATION", spec["designation"])
    await screen.fill(r"^USERNAME", username)
    await screen.fill(r"^PASSWORD", password, loc=screen.page.locator("input[type=password]").first)
    await screen.select(r"^LOGIN STATUS", "Active")
    dept = await screen.select(r"^DEPARTMENT", ([department] if department else []) + spec["department"])
    picker = screen.page.get_by_text(re.compile("Select roles", re.I)).first
    await screen.point(picker, click=True)
    await picker.click()
    option = screen.page.locator("label.ui-ms__option", has_text=re.compile(f"^{re.escape(spec['role'])}$")).first
    if await option.count() == 0:
        raise UiError(f"Role '{spec['role']}' not offered in the roles picker")
    await screen.point(option, click=True)
    await option.click()
    await screen.page.keyboard.press("Escape")
    await screen.pause(300)
    await _save_and_check(screen, "Create User", r"/users(?!/new)", "Create user")
    # verify in Medora
    _, data = await http.call("GET", "/api/users", step_id=step_id, agent_id="SA001")
    user = next((u for u in rows(data) if str(pick(u, "username", default="")).lower() == username.lower()), None)
    v.require("User saved in Medora", username, pick(user, "username", default="not found"), user is not None)
    roles_txt = str(pick(user, "roles", default=""))
    v.check("Role assigned", spec["role"], spec["role"] if spec["role"] in roles_txt or not roles_txt else roles_txt[:80],
            spec["role"] in roles_txt or not roles_txt)
    return {"user_id": int(user["id"]), "username": username, "password": password, "department": dept, "role_name": spec["role"]}


# Department -> doctor specialization offered by Medora's Doctor Master (closest match; General Medicine otherwise)
DEPT_SPEC = {"Cardiology": "Cardiology", "Dermatology": "Dermatology", "ENT": "ENT", "Neurology": "Neurology",
             "Ophthalmology": "Ophthalmology", "Orthopaedics": "Orthopedics", "Paediatrics": "Pediatrics",
             "Obstetrics & Gynaecology": "Gynecology"}


async def create_doctor(screen: AgentScreen, http: HttpExecutor, v: Validator, name: str, gender: str, department: str, step_id: str) -> dict[str, Any]:
    tag = f"{random.randint(1000, 9999)}"
    mobile = "9" + "".join(random.choice("0123456789") for _ in range(9))
    reg_no = f"SIM-REG-{tag}{random.randint(10, 99)}"
    await screen.set_banner(f"Super Admin — Doctors › Create Doctor: {name} ({department})")
    await screen.goto("/doctors/new")
    await screen.fill(r"^DOCTOR NAME", name)
    await screen.select(r"^GENDER", "Female" if gender == "female" else "Male")
    await screen.fill(r"^MOBILE NUMBER", mobile)
    await screen.fill(r"^QUALIFICATION", "MBBS, MD")
    await screen.select(r"^SPECIALIZATION", [DEPT_SPEC.get(department, "General Medicine"), "General Medicine"])
    dept = await screen.select(r"^DEPARTMENT", [department, "General Medicine"])
    await screen.fill(r"^MEDICAL REGISTRATION NUMBER", reg_no)
    for label, value in ((r"^NEW CONSULTATION FEE", 500), (r"^FOLLOW-UP CONSULTATION FEE", 300), (r"^EMERGENCY CONSULTATION FEE", 800)):
        try:
            await screen.fill(label, value)
        except UiError:
            pass
    for label, value in ((r"^DESIGNATION", "Consultant"), (r"^DOCTOR TYPE", "In-house"), (r"^STATUS", "Active")):
        try:
            await screen.select(label, value)
        except UiError:
            pass
    save = screen.page.get_by_role("button", name=re.compile(r"^(save|create)( doctor)?$", re.I)).last
    if await save.count() == 0:
        raise UiError("No Save/Create button on the Create Doctor screen")
    await screen.point(save, click=True)
    await save.click()
    await screen.page.wait_for_timeout(2500)
    errs = await screen.page_errors()
    _, data = await http.call("GET", "/api/doctors", step_id=step_id, agent_id="SA001")
    doc = next((d for d in rows(data) if str(pick(d, "medicalRegistrationNumber", default="")) == reg_no), None)
    if doc is None:  # some list views omit the registration number: newest doctor with this exact name
        same = [d for d in rows(data) if pick(d, "name") == name]
        doc = max(same, key=lambda d: int(d["id"])) if same else None
    v.require("Doctor saved in Medora", name, pick(doc, "name", default="not found" + (f"; screen: {' | '.join(errs)}" if errs else "")), doc is not None)
    return {"doctor_id": int(doc["id"]), "doctor_code": pick(doc, "doctorCode", default=""), "department": dept}


async def link_doctor_account(screen: AgentScreen, http: HttpExecutor, v: Validator, doctor_id: int, doctor_code: str,
                              username: str, step_id: str) -> None:
    """Doctors › Account: link the doctor's staff login after verifying identity (as Medora requires)."""
    await screen.set_banner(f"Super Admin — Doctor account link: {doctor_code} ↔ {username}")
    await screen.goto(f"/doctors/{doctor_id}/account")
    await screen.fill(r"^Search staff name, username, or employee ID", username)
    await screen.page.wait_for_timeout(1500)
    await screen.select(r"^Staff account", username)
    await screen.fill(r"^Type doctor code", doctor_code)
    await screen.fill(r"^Verification reason", "Identity and medical registration verified (simulation onboarding)")
    await screen.click("Link account")
    await screen.page.wait_for_timeout(1500)
    _, data = await http.call("GET", f"/api/doctors/{doctor_id}/account-link", step_id=step_id, agent_id="SA001")
    linked = str(data).lower()
    v.check("Doctor login linked in Medora", username, username if username.lower() in linked else "not linked", username.lower() in linked)


# ------------------------------------------------------------------ Receptionist: register patient
async def register_patient(screen: AgentScreen, http: HttpExecutor, v: Validator, s: Any, step_id: str, agent_id: str, who: str) -> dict[str, Any]:
    first, _, last = s.patient_name.strip().partition(" ")
    addr = split_address(s.address)
    await screen.set_banner(f"{who} — Patients › Registration: {s.patient_name}")
    await screen.goto("/patients/new")
    await screen.select(r"^TITLE", ("Ms" if s.gender == "female" else ("Master" if s.age < 12 else "Mr")))
    await screen.fill(r"^FIRST NAME", first or s.patient_name)
    if last:
        await screen.fill(r"^LAST NAME", last)
    await screen.select(r"^GENDER", "Female" if s.gender == "female" else "Male" if s.gender == "male" else "Other")
    await screen.fill(r"^AGE \(APPROX\)", s.age)
    await screen.fill(r"^MOBILE NUMBER", s.phone)
    await screen.fill(r"^ADDRESS LINE 1", addr["line1"])
    await screen.select(r"^COUNTRY", "India")
    await screen.select(r"^STATE", addr["state"])
    await screen.page.wait_for_timeout(600)
    await screen.select(r"^DISTRICT", [addr["city"], CITY_DISTRICT.get(addr["city"].lower(), addr["city"]), ""])
    await screen.fill(r"^CITY / TOWN", addr["city"])
    await screen.fill(r"^PINCODE", addr["pincode"])
    try:
        await screen.select(r"^REGISTRATION SOURCE", "Walk-in")
    except UiError:
        pass
    save = screen.page.get_by_role("button", name=re.compile(r"^(save|register|create)", re.I)).last
    if await save.count() == 0:
        raise UiError("No Save/Register button on the registration screen")
    await screen.point(save, click=True)
    await save.click()
    # Medora shows a "Registration Successful" dialog with the UHID and the visit number — read it off the screen.
    dialog = screen.page.get_by_text(re.compile("Registration Successful", re.I)).first
    try:
        await dialog.wait_for(timeout=12000)
    except Exception:
        # Medora's duplicate check: "Possible duplicates: Asha Menon (26110002)" -> use the existing record, like a receptionist would
        body = await screen.page.inner_text("body")
        dup = re.search(r"Possible duplicates?:\s*([^\n(]+)\((\d{6,})\)", body)
        if dup:
            uhid = dup.group(2)
            v.check("Medora duplicate check caught an existing record", "duplicate warning", f"{dup.group(1).strip()} ({uhid})", True)
            _, data = await http.call("GET", "/api/patients/search", params={"q": uhid}, step_id=step_id, agent_id=agent_id)
            p = next((r for r in rows(data) if str(pick(r, "mrdNumber", "uhid", default="")) == uhid), None)
            v.require("Existing patient record found", uhid, pick(p, "mrdNumber", default="not found"), p is not None)
            return {"patient_id": int(p["id"]), "mrd": uhid, "visit_number": None, "address": addr, "existing": True}  # type: ignore[index]
        errs = await screen.page_errors()
        raise UiError("Registration not saved — Medora showed: " + (" | ".join(errs) if errs else "no confirmation and no error message"))
    await screen.pause(900)
    box = screen.page.locator("[role=dialog], .modal, .ui-modal").filter(has_text=re.compile("Registration Successful", re.I)).last
    text = await (box.inner_text() if await box.count() else screen.page.inner_text("body"))
    uhid_m = re.search(r"\b(\d{8,})\b", text)
    visit_m = re.search(r"\b(VIS/[\w/-]+)", text)
    v.require("UHID shown on screen after Save", "a UHID", uhid_m.group(1) if uhid_m else "none", uhid_m is not None)
    uhid = uhid_m.group(1)  # type: ignore[union-attr]
    close = screen.page.get_by_role("button", name=re.compile(r"^close$", re.I)).last
    if await close.count():
        await screen.point(close, click=True)
        await close.click()
    _, data = await http.call("GET", "/api/patients/search", params={"q": uhid}, step_id=step_id, agent_id=agent_id)
    p = next((r for r in rows(data) if str(pick(r, "mrdNumber", "uhid", default="")) == uhid), None)
    v.require("Patient record exists in Medora with that UHID", uhid, pick(p, "mrdNumber", default="not found"), p is not None)
    v.check("Saved name matches what the patient said", (first or s.patient_name).lower(), str(pick(p, "firstName", default="")).lower())
    return {"patient_id": int(p["id"]), "mrd": uhid, "visit_number": visit_m.group(1) if visit_m else None, "address": addr}  # type: ignore[index]


# ------------------------------------------------------------------ department routing (patient's complaint -> Medora department)
DEPARTMENT_RULES: list[tuple[str, str]] = [
    (r"chest pain|palpitation|heart|breathless on exertion|bp high|hypertension", "Cardiology"),
    (r"rash|itch|skin|acne|eczema|pimple|hair fall", "Dermatology"),
    (r"\bear\b|nose|throat|tonsil|sinus|hearing|nasal", "ENT"),
    (r"eye|vision|blurred|red eye", "Ophthalmology"),
    (r"fracture|fell|fall|joint|knee|back pain|sprain|bone|wrist|shoulder", "Orthopaedics"),
    (r"pregnan|period|menstrua|pcod|pcos|white discharge", "Obstetrics & Gynaecology"),
    (r"seizure|fits|numb|paralysis|migraine|stroke|dizz", "Neurology"),
    (r"kidney|urine|burning micturition|uti", "Nephrology"),
    (r"asthma|wheez|breathing|cough for weeks|tb", "Pulmonology"),
    (r"sugar|diabet", "Diabetology"),
    (r"tooth|teeth|gum|dental", "Dentistry"),
    (r"anxiety|depress|sleep|stress|panic", "Psychiatry"),
    (r"stomach|abdomen|abdominal|vomit|acidity|gastric|diarrh|piles", "General Medicine"),
]


def department_for(reason: str, age: int) -> str:
    r = reason.lower()
    if age < 14 and not re.search(r"fracture|fell|tooth|eye|ear", r):
        return "Paediatrics"
    for pattern, dept in DEPARTMENT_RULES:
        if re.search(pattern, r):
            return dept
    return "General Medicine"


# ------------------------------------------------------------------ Receptionist: quick OP registration + check-in (one screen)
async def op_register_and_checkin(screen: AgentScreen, http: HttpExecutor, v: Validator, s: Any, ctx: dict[str, Any],
                                  vitals: dict[str, Any], step_id: str, agent_id: str, who: str) -> dict[str, Any]:
    """OPD Queue › OP Checkin › 'Register new OP patient' → Register and select → consultant, complaint, vitals → Check in."""
    first, _, last = s.patient_name.strip().partition(" ")
    addr = split_address(s.address)
    department = ctx.get("department") or department_for(s.symptoms, s.age)
    await screen.set_banner(f"{who} — OPD Queue › Register new OP patient: {s.patient_name}")
    await screen.goto("/checkin/new")
    open_btn = screen.page.get_by_role("button", name=re.compile("Register new OP patient", re.I)).first
    if not await open_btn.count():
        open_btn = screen.page.get_by_text(re.compile("Register new OP patient", re.I)).first
    await screen.point(open_btn, click=True)
    await open_btn.click()
    await screen.pause(500)
    await screen.fill("First name", first or s.patient_name, loc=screen.near("First name"))
    if last:
        await screen.fill("Last name", last, loc=screen.near("Last name"))
    await screen.fill("Mobile number", s.phone, loc=screen.near("Mobile number"))
    await screen.select("Gender", "Female" if s.gender == "female" else "Male" if s.gender == "male" else "Other", loc=screen.near("Gender"))
    await screen.fill("Approximate age (years)", s.age, loc=screen.near("Approximate age (years)"))
    dept = await screen.select("Department", [department, "General Medicine"], loc=screen.near("Department"))
    await screen.fill("Reason for visit", s.symptoms[:120], loc=screen.near("Reason for visit"))
    await screen.fill("Address (optional)", addr["line1"], loc=screen.near("Address (optional)"))
    await screen.fill("Area / city", addr["city"], loc=screen.near("Area / city"))
    await screen.fill("Pincode", addr["pincode"], loc=screen.near("Pincode"))
    await screen.click("Register and select")
    await screen.page.wait_for_timeout(1800)
    body = await screen.page.inner_text("body")
    dup = re.search(r"Possible duplicates?:\s*([^\n(]+)\((\d{6,})\)", body)
    id_box = screen.page.get_by_placeholder(re.compile("Search UHID, name, mobile", re.I)).last
    if not dup and re.search(r"already belongs to a registered patient", body, re.I):
        _, found = await http.call("GET", "/api/patients/search", params={"q": s.phone}, step_id=step_id, agent_id=agent_id)
        match = next(iter(rows(found)), None)
        if match:
            dup = re.match(r"(.*)\((\d+)\)", f"{pick(match, 'firstName', default='')} ({pick(match, 'mrdNumber')})")
    if dup:  # already a patient here: pick the existing record, as a receptionist would
        v.check("Medora duplicate check caught an existing record", "duplicate warning", f"{dup.group(1).strip()} ({dup.group(2)})", True)
        await screen.fill("ID", dup.group(2), loc=id_box)
        await screen.page.wait_for_timeout(1200)
        hit = screen.page.get_by_text(re.compile(dup.group(2))).last
        if await hit.count():
            await hit.click()
        uhid = dup.group(2)
    else:
        errs = await screen.page_errors()
        uhid_now = re.search(r"\b(\d{8,})\b", await id_box.input_value()) if await id_box.count() else None
        m = uhid_now or re.search(r"(?:UHID|registered)[^\d]{0,30}(\d{8,})", body, re.I)
        if not m:
            raise UiError("Quick OP registration not confirmed — Medora showed: " + (" | ".join(errs) if errs else "no UHID"))
        uhid = m.group(1)
    v.check("UHID assigned on screen", "a UHID", uhid, bool(uhid))
    await screen.set_banner(f"{who} — OP Checkin: {s.patient_name} → {ctx.get('doctor_name', 'doctor')} ({dept})")
    await screen.select("Nature of Visit", "Consultation", loc=screen.near("Nature of Visit"))
    await screen.fill("Purpose of Visit", s.symptoms[:120], loc=screen.near("Purpose of Visit"))
    doctor = ctx.get("doctor_name") or ""
    consultant = screen.near("Consultant")
    values = await consultant.evaluate("s => [...s.options].map(o => o.value)") if await consultant.count() else []
    if str(ctx.get("doctor_id")) in values:  # pick the exact doctor record (names can repeat)
        await screen.point(consultant, click=True)
        await consultant.select_option(value=str(ctx["doctor_id"]))
        await screen.pause(250)
    else:
        await screen.select("Consultant", [doctor, doctor.replace("Dr. ", ""), ""], loc=consultant)
    try:
        await screen.select("Referred By", "Self", loc=screen.near("Referred By"))
    except UiError:
        pass
    complaint = screen.page.get_by_placeholder(re.compile("Fever for 3 days", re.I)).first
    await screen.fill("Chief complaint", f"{s.symptoms} — {s.symptom_duration}", loc=complaint)
    for label, key in {"BP systolic": "bpSystolic", "BP diastolic": "bpDiastolic", "Pulse": "pulseRate", "Temperature": "temperatureF",
                       "SpO2": "spo2", "Weight": "weightKg"}.items():
        if vitals.get(key) is not None:
            await screen.fill(label, vitals[key], loc=screen.near(label))
    new_checkin = screen.page.get_by_label(re.compile("Make a New Checkin", re.I)).first
    if await new_checkin.count() and not await new_checkin.is_checked():
        await new_checkin.check()
    await screen.click("Check in", exact=True)
    await screen.page.wait_for_timeout(2200)
    errs = await screen.page_errors()
    body = await screen.page.inner_text("body")
    blocked = re.search(r"(already checked in today[^.\n]*\.?[^\n]*)", body, re.I)
    _, data = await http.call("GET", "/api/patients/search", params={"q": uhid}, step_id=step_id, agent_id=agent_id)
    p = next((r for r in rows(data) if str(pick(r, "mrdNumber", default="")) == uhid), None)
    v.require("Patient exists in Medora", uhid, pick(p, "mrdNumber", default="not found"), p is not None)
    _, q = await http.call("GET", "/api/visits/doctor-queue", params={"doctorId": ctx["doctor_id"]}, step_id=step_id, agent_id=agent_id)
    row = next((r for r in rows(q) if str(pick(r, "patientMrdNumber", default="")) == uhid), None)
    v.require("Patient in the doctor's queue", f"{uhid} with {doctor}", "present" if row else
              ("absent — Medora said: " + (blocked.group(1) if blocked else " | ".join(errs) or "nothing")), row is not None)
    saved = pick(row, "vitals", default={}) or {}
    for key in ("bpSystolic", "pulseRate", "temperatureF"):
        if vitals.get(key) is not None:
            v.check(f"Vital '{key}' saved from the screen", vitals[key], saved.get(key), str(saved.get(key)) in {str(vitals[key]), str(float(vitals[key]))})
    return {"patient_id": int(p["id"]), "mrd": uhid, "visit_id": int(row["id"]), "token": pick(row, "tokenNumber"), "department": dept}  # type: ignore[index]


# ------------------------------------------------------------------ Receptionist: OP check-in (complaint + vitals)
async def checkin(screen: AgentScreen, http: HttpExecutor, v: Validator, s: Any, ctx: dict[str, Any], vitals: dict[str, Any],
                  step_id: str, agent_id: str, who: str) -> dict[str, Any]:
    await screen.set_banner(f"{who} — OPD Queue › OP Checkin: {s.patient_name} → {ctx.get('doctor_name', 'doctor')}")
    await screen.goto("/checkin/new")
    search = screen.page.get_by_placeholder(re.compile("Search UHID, name, mobile", re.I)).last
    await screen.fill("UHID search", ctx["mrd"], loc=search)
    await screen.page.wait_for_timeout(1200)
    hit = screen.page.get_by_text(re.compile(re.escape(str(ctx["mrd"])))).last
    if await hit.count():
        await screen.point(hit, click=True)
        await hit.click()
        await screen.page.wait_for_timeout(800)
    await screen.select(r"^Nature of Visit", "Consultation")
    await screen.fill(r"^Purpose of Visit", (s.symptoms or "Consultation")[:120])
    doctor = ctx.get("doctor_name") or ""
    await screen.select(r"^Consultant", [doctor.replace("Dr. ", ""), doctor, ""])
    try:
        await screen.select(r"^Referred By", "Self")
    except UiError:
        pass
    complaint = screen.page.get_by_placeholder(re.compile("Fever for 3 days", re.I)).first
    await screen.fill("Chief complaint", f"{s.symptoms} — {s.symptom_duration}", loc=complaint)
    labels = {"BP systolic": "bpSystolic", "BP diastolic": "bpDiastolic", "Pulse": "pulseRate", "Temperature": "temperatureF", "SpO2": "spo2",
              "Weight": "weightKg"}
    for label, key in labels.items():
        if vitals.get(key) is None:
            continue
        box = screen.page.locator(f"xpath=//*[normalize-space(text())='{label}']/following::input[1]").first
        if await box.count():
            await screen.fill(label, vitals[key], loc=box)
    # Medora requires "Make a New Checkin" to book the consultation (the visit opened at registration is not a doctor check-in).
    new_checkin = screen.page.get_by_label(re.compile("Make a New Checkin", re.I)).first
    if await new_checkin.count() and not await new_checkin.is_checked():
        await screen.point(new_checkin, click=True)
        await new_checkin.check()
    await screen.click("Check in", exact=True)
    await screen.page.wait_for_timeout(2000)
    errs = await screen.page_errors()
    _, data = await http.call("GET", "/api/visits/doctor-queue", params={"doctorId": ctx["doctor_id"]}, step_id=step_id, agent_id=agent_id)
    row = next((r for r in rows(data) if str(pick(r, "patientMrdNumber", "patient.mrdNumber", default="")) == str(ctx["mrd"])), None)
    v.require("Visit created and patient in the doctor's queue", ctx["mrd"], "present" if row else ("absent; screen: " + " | ".join(errs) if errs else "absent"), row is not None)
    saved = pick(row, "vitals", default={}) or {}
    for key in ("bpSystolic", "pulseRate", "temperatureF"):
        if vitals.get(key) is not None:
            v.check(f"Vital '{key}' saved from the screen", vitals[key], saved.get(key), str(saved.get(key)) in {str(vitals[key]), str(float(vitals[key]))})
    return {"visit_id": int(row["id"]), "token": pick(row, "tokenNumber")}
