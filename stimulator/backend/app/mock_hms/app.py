"""MOCK HMS — an in-memory stand-in that speaks the same contract as the Medora API.

Response envelope ``{success, data, message}``, status codes and the key validation rules
(e.g. systolic > diastolic, unknown medicine -> 422, admitted patient cannot check in -> 409,
out of stock -> 409) follow medora-main/backend. Synthetic data only; resets on restart or via
``POST /mock-hms/__reset``.

Fault injection (mock only): a request carrying ``X-Mock-Fault: WRITES`` fails every non-GET call
with 503; ``X-Mock-Fault: ALL`` fails every call. The simulator sets it for step types listed in a
scenario's ``fault_injection`` so failure handling can be tested.
"""
from __future__ import annotations

import hashlib
import json
import os
import secrets
from pathlib import Path
from datetime import datetime
from typing import Any

from fastapi import APIRouter, FastAPI, Request
from fastapi.responses import JSONResponse

from ..config import BACKEND_DIR, settings

LAB_CATALOG = [
    ("CBC", "Complete Blood Count (CBC)", 350), ("NS1", "Dengue NS1 Antigen", 600), ("MP", "Malaria Parasite (Smear)", 200),
    ("RBS", "Blood Sugar (Random)", 100), ("LFT", "Liver Function Test", 700), ("RFT", "Renal Function Test", 650),
    ("URINE", "Urine Routine", 150), ("CRP", "C-Reactive Protein", 450), ("WIDAL", "Widal Test", 250), ("TFT", "Thyroid Profile", 800),
]
MODALITIES = [("XR", "X-Ray", 400), ("USG", "Ultrasound", 1200), ("CT", "CT Scan", 3000), ("MRI", "MRI", 6500)]
MEDICATIONS = [
    ("Paracetamol 650 mg Tablet", "Paracetamol", "tablet", 2.5), ("Pantoprazole 40 mg Tablet", "Pantoprazole", "tablet", 6.0),
    ("Cetirizine 10 mg Tablet", "Cetirizine", "tablet", 1.8), ("Amoxicillin 500 mg Capsule", "Amoxicillin", "capsule", 7.5),
    ("Azithromycin 500 mg Tablet", "Azithromycin", "tablet", 22.0), ("Ibuprofen 400 mg Tablet", "Ibuprofen", "tablet", 2.0),
    ("Ondansetron 4 mg Tablet", "Ondansetron", "tablet", 4.0), ("ORS Sachet", "Oral Rehydration Salts", "powder", 20.0),
    ("Metformin 500 mg Tablet", "Metformin", "tablet", 1.5), ("Amlodipine 5 mg Tablet", "Amlodipine", "tablet", 2.2),
]


# Role -> API path prefixes it may call (coarse RBAC, like Medora's module permissions). "*" = everything.
ROLES = [
    (1, "super_admin", "Super Admin", ["*"]),
    (2, "receptionist", "Receptionist", ["/api/patients", "/api/visits", "/api/doctors"]),
    (3, "doctor", "Doctor", ["/api/visits", "/api/clinical", "/api/laboratory", "/api/radiology", "/api/op-prescriptions",
                             "/api/pharmacy/medications", "/api/patients", "/api/inpatient"]),
    (4, "nurse", "Nurse", ["/api/visits", "/api/patients"]),
    (5, "lab_technician", "Lab Technician", ["/api/laboratory", "/api/patients"]),
    (6, "radiographer", "Radiographer", ["/api/radiology", "/api/patients"]),
    (7, "pharmacist", "Pharmacist", ["/api/pharmacy", "/api/patients"]),
    (8, "billing_executive", "Billing Executive", ["/api/billing", "/api/visits", "/api/patients"]),
    (9, "ward_nurse", "Ward Nurse", ["/api/inpatient", "/api/patients"]),
    (10, "emergency_doctor", "Emergency Doctor", ["/api/emergency", "/api/visits", "/api/clinical", "/api/laboratory", "/api/radiology",
                                                  "/api/op-prescriptions", "/api/pharmacy/medications", "/api/patients"]),
]
DEPARTMENTS = ["General Medicine", "Front Office", "Nursing", "Laboratory", "Radiology", "Pharmacy", "Billing", "Inpatient Ward", "Emergency"]
STATE_FILE = Path(os.environ.get("SIM_MOCK_STATE", str(BACKEND_DIR / "mock_hms_state.json")))


class Store:
    def __init__(self) -> None:
        self.reset(persist=False)
        self.load()

    def reset(self, persist: bool = True) -> None:
        self.seq: dict[str, int] = {}
        self.tokens: dict[str, int] = {}  # token -> user id (0 = configured super admin)
        self.departments = [{"id": i + 1, "name": n, "isClinical": n in {"General Medicine", "Emergency"}, "isActive": True}
                            for i, n in enumerate(DEPARTMENTS)]
        self.specializations = [{"id": 1, "name": "General Medicine"}, {"id": 2, "name": "Emergency Medicine"}, {"id": 3, "name": "Orthopaedics"}]
        self.roles = [{"id": i, "code": c, "name": n, "isActive": True, "paths": p} for i, c, n, p in ROLES]
        self.users: dict[int, dict] = {}
        self.doctors: list[dict] = []  # the hospital starts with no doctors — the Super Admin hires them
        self.lab_tests = [{"id": i + 1, "code": c, "name": n, "price": p, "isActive": True} for i, (c, n, p) in enumerate(LAB_CATALOG)]
        self.modalities = [{"id": i + 1, "modalityCode": c, "modalityName": n, "price": p, "isActive": True} for i, (c, n, p) in enumerate(MODALITIES)]
        self.medications = [{"id": i + 1, "brandName": b, "genericName": g, "form": f, "price": p, "stock": 500} for i, (b, g, f, p) in enumerate(MEDICATIONS)]
        self.beds = [{"id": i + 1, "number": f"GW-{i + 1:02d}", "wardName": "General Ward", "status": "available"} for i in range(6)]
        self.patients: dict[int, dict] = {}
        self.visits: dict[int, dict] = {}
        self.encounters: dict[int, dict] = {}
        self.lab_orders: dict[int, dict] = {}
        self.rad_orders: dict[int, dict] = {}
        self.rx: dict[int, dict] = {}
        self.rx_lines: dict[int, dict] = {}
        self.dispenses: list[dict] = []
        self.invoices: dict[int, dict] = {}
        self.admissions: dict[int, dict] = {}
        self.observations: list[dict] = []
        self.er_cases: dict[int, dict] = {}
        if persist:
            self.save()

    # --- persistence: the mock behaves like a real HMS whose data survives restarts
    def save(self) -> None:
        def enc(v: Any) -> Any:
            if isinstance(v, dict) and v and all(isinstance(k, int) for k in v):
                return {"__intdict__": [[k, enc(x)] for k, x in v.items()]}
            return v
        data = {k: enc(v) for k, v in self.__dict__.items() if k != "tokens"}
        try:
            STATE_FILE.write_text(json.dumps(data), encoding="utf-8")
        except OSError:
            pass

    def load(self) -> None:
        try:
            data = json.loads(STATE_FILE.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return
        for k, v in data.items():
            if isinstance(v, dict) and "__intdict__" in v:
                v = {int(a): b for a, b in v["__intdict__"]}
            setattr(self, k, v)

    def role_paths(self, user_id: int) -> list[str]:
        if user_id == 0:
            return ["*"]
        user = self.users.get(user_id)
        if not user or not user.get("isActive", True):
            return []
        return [p for r in self.roles if r["id"] in user["roleIds"] for p in r["paths"]]

    def next(self, name: str) -> int:
        self.seq[name] = self.seq.get(name, 0) + 1
        return self.seq[name]


store = Store()
router = APIRouter()


def ok(data: Any, status: int = 200, message: str = "OK") -> JSONResponse:
    return JSONResponse({"success": True, "message": message, "data": data}, status_code=status)


def err(status: int, message: str, errors: Any = None) -> JSONResponse:
    body: dict[str, Any] = {"success": False, "message": message}
    if errors:
        body["errors"] = errors
    return JSONResponse(body, status_code=status)


def now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def yy() -> str:
    return datetime.now().strftime("%y")


async def body_of(request: Request) -> dict:
    try:
        data = await request.json()
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def missing(body: dict, *fields: str) -> JSONResponse | None:
    absent = [f for f in fields if body.get(f) in (None, "")]
    return err(422, "Validation failed", {f: "Required" for f in absent}) if absent else None


def visit_view(v: dict) -> dict:
    p = store.patients.get(v["patientId"], {})
    return {**v, "patientMrdNumber": p.get("mrdNumber"), "patientName": f"{p.get('firstName', '')} {p.get('lastName', '')}".strip(),
            "patientAgeYears": p.get("ageYears")}


def lab_view(o: dict) -> dict:
    return dict(o)


# ------------------------------------------------------------------ middleware-ish dependencies
def mount(app: FastAPI, prefix: str = "/mock-hms") -> None:
    sub = FastAPI(title="Mock HMS (Medora contract)", docs_url="/docs")

    @sub.middleware("http")
    async def auth_and_faults(request: Request, call_next):
        fault = request.headers.get("X-Mock-Fault", "").upper()
        if fault == "ALL" or (fault == "WRITES" and request.method != "GET"):
            return err(503, "Injected fault (mock HMS): service unavailable")
        path = request.url.path
        open_paths = ("/health", "/api/auth/login", "/__reset", "/docs", "/openapi.json")
        if not path.endswith(open_paths):
            header = request.headers.get("Authorization", "")
            token = header[7:] if header.startswith("Bearer ") else ""
            if token not in store.tokens:
                return err(401, "Missing or invalid authorization header")
            api_path = path[path.index("/api/"):] if "/api/" in path else path
            allowed = store.role_paths(store.tokens[token])
            if "*" not in allowed and not any(api_path.startswith(p) for p in allowed):
                return err(403, "You do not have permission to perform this action")
        # Handlers mutate the store without awaiting mid-update, so the single asyncio thread serialises them.
        response = await call_next(request)
        if request.method != "GET" and response.status_code < 400:
            store.save()
        return response

    sub.include_router(router)
    app.mount(prefix, sub)


@router.get("/health")
async def health():
    return ok({"service": "mock-hms", "env": "simulation"}, message="Mock HMS is healthy")


@router.post("/__reset")
async def reset():
    store.reset()
    return ok({"reset": True})


def _hash(pw: str) -> str:
    return hashlib.sha256(("mock-salt:" + pw).encode()).hexdigest()


@router.post("/api/auth/login")
async def login(request: Request):
    b = await body_of(request)
    token = secrets.token_urlsafe(24)
    if b.get("username") == settings.mock_username and b.get("password") == settings.mock_password:
        store.tokens[token] = 0
        return ok({"token": token, "user": {"id": 0, "username": b["username"], "isSuperAdmin": True}}, message="Login successful")
    user = next((u for u in store.users.values() if u["username"].lower() == str(b.get("username", "")).lower()), None)
    if not user or user["passwordHash"] != _hash(str(b.get("password", ""))) or not user.get("isActive", True):
        return err(401, "Invalid username or password")
    store.tokens[token] = user["id"]
    return ok({"token": token, "user": {k: v for k, v in user.items() if k != "passwordHash"}}, message="Login successful")


# ------------------------------------------------------------------ administration (users, roles, doctors)
@router.get("/api/roles")
async def roles():
    return ok([{k: v for k, v in r.items() if k != "paths"} for r in store.roles])


@router.get("/api/departments/active")
async def departments():
    return ok([d for d in store.departments if d["isActive"]])


@router.get("/api/specializations")
async def specializations():
    return ok(store.specializations)


@router.post("/api/users")
async def create_user(request: Request):
    b = await body_of(request)
    if (m := missing(b, "employeeId", "fullName", "mobileNumber", "departmentId", "username", "password")):
        return m
    import re
    if not re.fullmatch(r"[a-zA-Z0-9._-]{3,80}", str(b["username"])):
        return err(422, "Validation failed", {"username": "Username may only contain letters, numbers, ., _, -"})
    pw = str(b["password"])
    if len(pw) < 8 or not re.search(r"[A-Za-z]", pw) or not re.search(r"[0-9]", pw):
        return err(422, "Validation failed", {"password": "At least 8 characters with a letter and a number"})
    role_ids = b.get("roleIds") or []
    if not role_ids or any(r not in {x["id"] for x in store.roles} for r in role_ids):
        return err(422, "Validation failed", {"roleIds": "At least one valid role is required"})
    if not any(d["id"] == b["departmentId"] for d in store.departments):
        return err(422, "Validation failed", {"departmentId": "Department is required"})
    if any(u["username"].lower() == b["username"].lower() for u in store.users.values()):
        return err(409, "Username already exists")
    uid = store.next("user")
    user = {"id": uid, **{k: b.get(k) for k in ("employeeId", "fullName", "mobileNumber", "gender", "designation", "departmentId", "username")},
            "roleIds": role_ids, "isActive": b.get("isActive", True), "passwordHash": _hash(pw), "createdAt": now()}
    store.users[uid] = user
    return ok({k: v for k, v in user.items() if k != "passwordHash"}, 201, "User created")


@router.get("/api/users/{uid}")
async def get_user(uid: int):
    u = store.users.get(uid)
    return ok({k: v for k, v in u.items() if k != "passwordHash"}) if u else err(404, "User not found")


@router.get("/api/doctors")
async def doctors():
    return ok(store.doctors)


@router.post("/api/doctors")
async def create_doctor(request: Request):
    b = await body_of(request)
    if (m := missing(b, "name", "mobileNumber", "qualification", "specializationId", "departmentId", "medicalRegistrationNumber")):
        return m
    if any(d.get("medicalRegistrationNumber") == b["medicalRegistrationNumber"] for d in store.doctors):
        return err(409, "Medical registration number already exists")
    dept = next((d for d in store.departments if d["id"] == b["departmentId"]), None)
    if not dept:
        return err(422, "Validation failed", {"departmentId": "Unknown department"})
    did = store.next("doctor")
    doc = {"id": did, "doctorCode": f"DOC-{did:04d}", "name": b["name"], "department": {"id": dept["id"], "name": dept["name"]},
           "departmentId": dept["id"], "qualification": b["qualification"], "medicalRegistrationNumber": b["medicalRegistrationNumber"],
           "consultationFee": b.get("consultationFee") or 500, "isActive": True}
    store.doctors.append(doc)
    return ok(doc, 201, "Doctor created")


# ------------------------------------------------------------------ patients


@router.get("/api/patients/search")
async def search_patients(q: str = ""):
    ql = q.strip().lower()
    out = []
    for p in store.patients.values():
        hay = f"{p['id']} {p['mrdNumber']} {p['firstName']} {p['lastName']}".lower()
        if ql and (ql == str(p["id"]) or ql in hay):
            adm = next((a for a in store.admissions.values() if a["patientId"] == p["id"] and a["status"] == "admitted"), None)
            out.append({**p, "currentAdmission": {"admissionId": adm["id"]} if adm else None})
    return ok(out)


@router.post("/api/patients")
async def create_patient(request: Request):
    b = await body_of(request)
    if (m := missing(b, "firstName", "gender")):
        return m
    if b["gender"] not in {"male", "female", "transgender", "other"}:
        return err(422, "Validation failed", {"gender": "Invalid enum value"})
    age = b.get("ageYears")
    if age is not None and not (0 <= int(age) <= 150):
        return err(422, "Validation failed", {"ageYears": "Out of range"})
    pid = store.next("patient")
    mrd = f"{datetime.now():%y%m}{store.next('uhid'):04d}"
    patient = {"id": pid, "mrdNumber": mrd, "firstName": b["firstName"], "lastName": b.get("lastName") or "", "gender": b["gender"],
               "ageYears": age, "contact": b.get("contact") or {}, "createdAt": now()}
    store.patients[pid] = patient
    return ok(patient, 201, "Patient registered")


@router.get("/api/patients/{pid}")
async def get_patient(pid: int):
    p = store.patients.get(pid)
    return ok(p) if p else err(404, "Patient not found")


# ------------------------------------------------------------------ visits
VITAL_RANGES = {"bpSystolic": (50, 300), "bpDiastolic": (30, 200), "pulseRate": (20, 250), "temperatureF": (90, 110), "spo2": (50, 100), "weightKg": (0.5, 400)}


def check_vitals(v: dict) -> JSONResponse | None:
    for k, (lo, hi) in VITAL_RANGES.items():
        if v.get(k) is not None and not (lo <= float(v[k]) <= hi):
            return err(422, "Validation failed", {k: f"Must be between {lo} and {hi}"})
    s, d = v.get("bpSystolic"), v.get("bpDiastolic")
    if (s is None) != (d is None):
        return err(422, "Validation failed", {"bpDiastolic": "Enter both blood pressure values"})
    if s is not None and d is not None and s <= d:
        return err(422, "Validation failed", {"bpSystolic": "Systolic must be higher than diastolic"})
    return None


@router.post("/api/visits/checkin")
async def checkin(request: Request):
    b = await body_of(request)
    if (m := missing(b, "patientId", "doctorId", "natureOfVisit", "purposeOfVisit")):
        return m
    if b["patientId"] not in store.patients:
        return err(404, "Patient not found")
    if not any(d["id"] == b["doctorId"] for d in store.doctors):
        return err(404, "Doctor not found")
    if any(a["patientId"] == b["patientId"] and a["status"] == "admitted" for a in store.admissions.values()):
        return err(409, "Patient is currently admitted; OP check-in is not allowed")
    vitals = {k: None for k in ("chiefComplaint", *VITAL_RANGES)} | (b.get("vitals") or {})
    if (bad := check_vitals(vitals)):
        return bad
    vitals["recordedAt"] = now() if any(vitals.get(k) is not None for k in VITAL_RANGES) else None
    vid = store.next("visit")
    token = sum(1 for v in store.visits.values() if v["doctorId"] == b["doctorId"]) + 1
    visit = {"id": vid, "patientId": b["patientId"], "doctorId": b["doctorId"], "natureOfVisit": b["natureOfVisit"],
             "purposeOfVisit": b["purposeOfVisit"], "tokenNumber": token, "queueState": "waiting", "checkedInAt": now(),
             "checkedOutAt": None, "vitals": vitals}
    store.visits[vid] = visit
    return ok(visit_view(visit), 201, "Checked in")


@router.get("/api/visits/doctor-queue")
async def doctor_queue(doctorId: int | None = None):
    if doctorId is None:
        return ok({"needsDoctor": True, "rows": [], "summary": {"total": 0}})
    rows_ = sorted((visit_view(v) for v in store.visits.values() if v["doctorId"] == doctorId and v["queueState"] != "checked_out"),
                   key=lambda r: r["tokenNumber"])
    return ok({"needsDoctor": False, "rows": rows_, "summary": {"total": len(rows_)}})


@router.get("/api/visits/{vid}")
async def get_visit(vid: int):
    v = store.visits.get(vid)
    return ok(visit_view(v)) if v else err(404, "Visit not found")


@router.patch("/api/visits/{vid}/vitals")
async def update_vitals(vid: int, request: Request):
    v = store.visits.get(vid)
    if not v:
        return err(404, "Visit not found")
    b = await body_of(request)
    merged = {**v["vitals"], **b}
    if (bad := check_vitals(merged)):
        return bad
    merged["recordedAt"] = now()
    v["vitals"] = merged
    return ok(visit_view(v))


@router.post("/api/visits/{vid}/complete-consultation")
async def complete_consultation(vid: int):
    v = store.visits.get(vid)
    if not v:
        return err(404, "Visit not found")
    if v["queueState"] == "checked_out":
        return err(409, "Visit is already checked out")
    v["queueState"], v["checkedOutAt"] = "checked_out", now()
    return ok(visit_view(v))


@router.get("/api/visits/{vid}/ordered-tests")
async def ordered_tests(vid: int):
    v = store.visits.get(vid)
    if not v:
        return err(404, "Visit not found")
    billed_text = " ".join(i["description"] for inv in store.invoices.values() if inv["patientId"] == v["patientId"] for i in inv["items"])
    out = []
    for o in store.lab_orders.values():
        if o["patientId"] == v["patientId"] and o["status"] != "cancelled":
            out.append({"kind": "laboratory", "orderNumber": o["orderNumber"], "name": o["testName"], "price": o["price"], "billed": o["orderNumber"] in billed_text})
    for o in store.rad_orders.values():
        if o["patientId"] == v["patientId"]:
            out.append({"kind": "radiology", "orderNumber": o["orderNumber"], "name": f"Scan: {o['studyName']}", "price": o["price"], "billed": o["orderNumber"] in billed_text})
    return ok(out)


# ------------------------------------------------------------------ clinical / emergency
@router.post("/api/clinical/encounters")
async def create_encounter(request: Request):
    b = await body_of(request)
    if (m := missing(b, "patientId")):
        return m
    if b["patientId"] not in store.patients:
        return err(404, "Patient not found")
    eid = store.next("encounter")
    enc = {"id": eid, **{k: b.get(k) for k in ("patientId", "visitId", "doctorId", "complaints", "examination", "assessment", "plan")},
           "encounterType": b.get("encounterType") or "consultation", "status": "draft", "createdAt": now()}
    store.encounters[eid] = enc
    return ok(enc, 201)


@router.get("/api/clinical/patients/{pid}/encounters")
async def list_encounters(pid: int):
    return ok([e for e in store.encounters.values() if e["patientId"] == pid])


@router.post("/api/emergency/cases")
async def create_er_case(request: Request):
    b = await body_of(request)
    if (m := missing(b, "patientId", "triageCategory", "chiefComplaint")):
        return m
    if b["triageCategory"] not in {"red", "yellow", "green"}:
        return err(422, "Validation failed", {"triageCategory": "Invalid enum value"})
    cid = store.next("er")
    case = {"id": cid, "caseNumber": f"ER/{yy()}/{cid:04d}", **b, "status": "in_care", "arrivedAt": now()}
    store.er_cases[cid] = case
    return ok(case, 201)


# ------------------------------------------------------------------ laboratory
@router.get("/api/laboratory/tests")
async def lab_tests():
    return ok([t for t in store.lab_tests if t["isActive"]])


@router.post("/api/laboratory/orders")
async def create_lab_order(request: Request):
    b = await body_of(request)
    if (m := missing(b, "patientId", "testId")):
        return m
    test = next((t for t in store.lab_tests if t["id"] == b["testId"] and t["isActive"]), None)
    if b["patientId"] not in store.patients or not test:
        return err(422, "Unknown patient or laboratory test")
    oid = store.next("lab")
    order = {"id": oid, "orderNumber": f"LAB/{yy()}/{oid:04d}", "patientId": b["patientId"], "testId": test["id"], "testName": test["name"],
             "price": test["price"], "doctorId": b.get("doctorId"), "priority": b.get("priority") or "routine", "status": "ordered",
             "specimenLabel": None, "resultValue": None, "resultUnit": None, "referenceRange": None, "orderedAt": now()}
    store.lab_orders[oid] = order
    return ok(lab_view(order), 201)


@router.get("/api/laboratory/orders")
async def list_lab_orders(patientId: int | None = None, status: str | None = None):
    out = [lab_view(o) for o in store.lab_orders.values() if (patientId is None or o["patientId"] == patientId) and (status is None or o["status"] == status)]
    return ok(out)


@router.patch("/api/laboratory/orders/{oid}/collect")
async def collect(oid: int, request: Request):
    o = store.lab_orders.get(oid)
    if not o:
        return err(404, "Laboratory order not found")
    b = await body_of(request)
    if len(str(b.get("specimenLabel") or "")) < 2:
        return err(422, "Validation failed", {"specimenLabel": "Required"})
    if o["status"] != "ordered":
        return err(409, f"Sample cannot be collected when the order is {o['status']}")
    o.update(status="collected", specimenLabel=b["specimenLabel"], collectedAt=now())
    return ok(lab_view(o))


@router.patch("/api/laboratory/orders/{oid}/result")
async def update_result(oid: int, request: Request):
    o = store.lab_orders.get(oid)
    if not o:
        return err(404, "Laboratory order not found")
    b = await body_of(request)
    if o["status"] not in {"collected", "processing"}:
        return err(409, f"Results cannot be entered when the order is {o['status']}")
    if b.get("status") == "processing" and "resultValue" not in b:
        o["status"] = "processing"
        return ok(lab_view(o))
    if not b.get("resultValue"):
        return err(422, "Validation failed", {"resultValue": "Required"})
    o.update(status="processing", resultValue=b["resultValue"], resultUnit=b.get("resultUnit"), referenceRange=b.get("referenceRange"),
             resultNotes=b.get("resultNotes"))
    return ok(lab_view(o))


@router.post("/api/laboratory/orders/{oid}/verify")
async def verify(oid: int, request: Request):
    o = store.lab_orders.get(oid)
    if not o:
        return err(404, "Laboratory order not found")
    b = await body_of(request)
    if b.get("patientAndSpecimenChecked") is not True or b.get("qualityControlChecked") is not True:
        return err(422, "Validation failed", {"patientAndSpecimenChecked": "Must be confirmed"})
    if not o.get("resultValue"):
        return err(409, "Enter a result before verification")
    o.update(status="verified", verifiedAt=now(), criticalResult=bool(b.get("criticalResult")))
    return ok(lab_view(o))


# ------------------------------------------------------------------ radiology
@router.get("/api/radiology/modalities")
async def modalities():
    return ok([m for m in store.modalities if m["isActive"]])


@router.post("/api/radiology/orders")
async def create_rad_order(request: Request):
    b = await body_of(request)
    if (m := missing(b, "patientId", "modalityId", "studyName")):
        return m
    mod = next((x for x in store.modalities if x["id"] == b["modalityId"] and x["isActive"]), None)
    if not mod:
        return err(422, "Imaging type is not available")
    oid = store.next("rad")
    order = {"id": oid, "orderNumber": f"RAD/{yy()}/{oid:04d}", "patientId": b["patientId"], "modalityId": mod["id"], "studyName": b["studyName"],
             "price": mod["price"], "status": "ordered", "orderedAt": now()}
    store.rad_orders[oid] = order
    return ok(order, 201)


@router.get("/api/radiology/orders")
async def list_rad_orders(patientId: int | None = None):
    return ok([o for o in store.rad_orders.values() if patientId is None or o["patientId"] == patientId])


# ------------------------------------------------------------------ prescriptions / pharmacy
@router.get("/api/pharmacy/medications")
async def medications():
    return ok(store.medications)


@router.post("/api/op-prescriptions")
async def create_rx(request: Request):
    b = await body_of(request)
    if not str(b.get("diagnosis") or "").strip():
        return err(422, "Validation failed", {"diagnosis": "Diagnosis is required"})
    if b.get("patientId") not in store.patients:
        return err(404, "Patient not found")
    items = b.get("items") or []
    ids = [i.get("medicationId") for i in items]
    if len(set(ids)) != len(ids):
        return err(422, "Validation failed", {"items": "A medicine is listed twice"})
    meds = {m["id"]: m for m in store.medications}
    if any(i not in meds for i in ids):
        return err(422, "Validation failed", {"items": "Unknown medicine"})
    visit = store.visits.get(b.get("visitId")) if b.get("visitId") else None
    rid = store.next("rx")
    lines = []
    for item in items:
        lid = store.next("rxline")
        line = {"id": lid, "prescriptionId": lid, "rxId": rid, "patientId": b["patientId"], "medicationId": item["medicationId"],
                "medicationName": meds[item["medicationId"]]["brandName"], "quantity": int(item.get("quantity") or 1), "dispensedQuantity": 0,
                "status": "active", **{k: item.get(k) for k in ("dosage", "frequency", "durationDays", "route", "instructions")}}
        store.rx_lines[lid] = line
        lines.append(line)
    rx = {"id": rid, "rxNumber": f"RX/{yy()}/{rid:04d}", "patientId": b["patientId"], "visitId": b.get("visitId"), "diagnosis": b["diagnosis"],
          "items": lines, "status": "active", "orders": {"laboratory": [], "radiology": [], "failed": []}, "createdAt": now()}
    store.rx[rid] = rx
    if visit and b.get("completeConsultation"):
        visit["queueState"], visit["checkedOutAt"] = "checked_out", now()
    return ok(rx, 201, "Prescription saved")


@router.get("/api/pharmacy/prescriptions/pending-dispense")
async def pending_dispense():
    return ok([{**l, "pendingQuantity": l["quantity"] - l["dispensedQuantity"]} for l in store.rx_lines.values()
               if l["status"] == "active" and l["dispensedQuantity"] < l["quantity"]])


@router.post("/api/pharmacy/inventory/dispense-prescriptions")
async def dispense(request: Request):
    b = await body_of(request)
    items = b.get("items") or []
    if not items:
        return err(422, "Validation failed", {"items": "Select at least one medicine"})
    meds = {m["id"]: m for m in store.medications}
    planned = []
    for it in items:
        line = store.rx_lines.get(it.get("prescriptionId"))
        if not line or line["patientId"] != b.get("patientId"):
            return err(422, "Prescription line does not belong to this patient")
        qty = int(it.get("quantity") or 0)
        if qty <= 0 or qty > line["quantity"] - line["dispensedQuantity"]:
            return err(422, "Quantity exceeds the prescribed balance")
        if meds[line["medicationId"]]["stock"] < qty:
            return err(409, f"Insufficient stock for {line['medicationName']}")
        planned.append((line, qty))
    total = 0.0
    for line, qty in planned:
        med = meds[line["medicationId"]]
        med["stock"] -= qty
        line["dispensedQuantity"] += qty
        if line["dispensedQuantity"] >= line["quantity"]:
            line["status"] = "dispensed"
        amount = round(qty * med["price"], 2)
        total += amount
        store.dispenses.append({"id": store.next("dispense"), "patientId": b["patientId"], "prescriptionId": line["id"],
                                "medicationName": line["medicationName"], "quantity": qty, "amount": amount, "dispensedAt": now()})
    return ok({"dispensed": len(planned), "totalAmount": round(total, 2)}, 201, "Dispensed")


@router.get("/api/pharmacy/inventory/dispenses")
async def dispenses(patientId: int):
    return ok([d for d in store.dispenses if d["patientId"] == patientId])


# ------------------------------------------------------------------ billing
@router.post("/api/billing/invoices")
async def create_invoice(request: Request):
    b = await body_of(request)
    items = b.get("items") or []
    if b.get("patientId") not in store.patients:
        return err(404, "Patient not found")
    if not items or any(len(str(i.get("description") or "")) < 2 or float(i.get("quantity") or 0) <= 0 or float(i.get("unitPrice", -1)) < 0 for i in items):
        return err(422, "Validation failed", {"items": "Each line needs a description, quantity > 0 and a price"})
    subtotal = round(sum(float(i["quantity"]) * float(i["unitPrice"]) for i in items), 2)
    total = round(subtotal - float(b.get("discount") or 0) + float(b.get("tax") or 0), 2)
    iid = store.next("invoice")
    inv = {"id": iid, "invoiceNumber": f"OPB/{yy()}/{iid:04d}", "patientId": b["patientId"], "items": items, "subtotal": subtotal,
           "totalAmount": total, "paidAmount": 0, "balance": total, "status": "open", "createdAt": now()}
    store.invoices[iid] = inv
    return ok(inv, 201, "Invoice created")


@router.get("/api/billing/invoices")
async def list_invoices(patientId: int | None = None):
    return ok([i for i in store.invoices.values() if patientId is None or i["patientId"] == patientId])


@router.post("/api/billing/invoices/{iid}/payments")
async def pay(iid: int, request: Request):
    inv = store.invoices.get(iid)
    if not inv:
        return err(404, "Invoice not found")
    b = await body_of(request)
    amount = float(b.get("amount") or 0)
    if amount <= 0 or b.get("method") not in {"cash", "card", "upi", "bank_transfer", "insurance"}:
        return err(422, "Validation failed", {"amount": "Positive amount and a valid method are required"})
    if amount > inv["balance"] + 0.001:
        return err(409, "Payment exceeds the balance due")
    inv["paidAmount"] = round(inv["paidAmount"] + amount, 2)
    inv["balance"] = round(inv["totalAmount"] - inv["paidAmount"], 2)
    inv["status"] = "paid" if inv["balance"] <= 0 else "partially_paid"
    return ok(inv, 200, "Payment recorded")


# ------------------------------------------------------------------ inpatient
@router.get("/api/inpatient/beds")
async def beds():
    return ok(store.beds)


@router.post("/api/inpatient/admissions")
async def admit(request: Request):
    b = await body_of(request)
    if (m := missing(b, "patientId", "bedId")):
        return m
    bed = next((x for x in store.beds if x["id"] == b["bedId"]), None)
    if not bed or bed["status"] != "available":
        return err(409, "Bed is not available")
    if any(a["patientId"] == b["patientId"] and a["status"] == "admitted" for a in store.admissions.values()):
        return err(409, "Patient is already admitted")
    aid = store.next("admission")
    adm = {"id": aid, "admissionNumber": f"IP/{yy()}/{aid:04d}", "patientId": b["patientId"], "bedId": bed["id"], "bedNumber": bed["number"],
           "doctorId": b.get("doctorId"), "reason": b.get("reason"), "status": "admitted", "admittedAt": now()}
    bed["status"] = "occupied"
    store.admissions[aid] = adm
    return ok(adm, 201, "Patient admitted")


@router.get("/api/inpatient/admissions")
async def admissions(patientId: int | None = None):
    return ok([a for a in store.admissions.values() if patientId is None or a["patientId"] == patientId])


@router.post("/api/inpatient/admissions/{aid}/observations")
async def observation(aid: int, request: Request):
    if aid not in store.admissions:
        return err(404, "Admission not found")
    b = await body_of(request)
    if not any(v not in (None, "") for v in b.values()):
        return err(422, "Record at least one observation")
    obs = {"id": store.next("obs"), "admissionId": aid, **b, "observedAt": now()}
    store.observations.append(obs)
    return ok(obs, 201)


@router.patch("/api/inpatient/admissions/{aid}/discharge")
async def discharge(aid: int, request: Request):
    adm = store.admissions.get(aid)
    if not adm:
        return err(404, "Admission not found")
    b = await body_of(request)
    if len(str(b.get("dischargeSummary") or "")) < 2 or b.get("medicationsReviewed") is not True:
        return err(422, "Validation failed", {"dischargeSummary": "Required; medications must be reviewed"})
    if adm["status"] == "discharged":
        return err(409, "Patient is already discharged")
    adm.update(status="discharged", dischargedAt=now(), dischargeSummary=b["dischargeSummary"])
    bed = next((x for x in store.beds if x["id"] == adm["bedId"]), None)
    if bed:
        bed["status"] = "available"
    return ok(adm, 200, "Patient discharged")
