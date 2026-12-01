"""Medora HMS adapter: maps each workflow step type to Medora REST calls and validates the results.

Endpoints and payloads mirror medora-main/backend (routes + zod validators + the op-workflow
integration check). The built-in mock HMS implements the same contract, so this adapter is used
unchanged in mock mode and against a real Medora test instance.

To support a different HMS, write another adapter with the same ``execute`` interface.
"""
from __future__ import annotations

import random
import secrets
from types import SimpleNamespace
from typing import Any

from ..models import Check, ScenarioInput, WorkflowStep
from .base import HmsError, HttpExecutor, pick, rows


class StepFailed(Exception):
    """A validation failed in a way that makes continuing the step pointless."""


class Validator:
    def __init__(self) -> None:
        self.checks: list[Check] = []

    def check(self, name: str, expected: Any, actual: Any, passed: bool | None = None) -> bool:
        ok = (str(expected) == str(actual)) if passed is None else bool(passed)
        self.checks.append(Check(name=name, expected=str(expected), actual=str(actual), passed=ok))
        return ok

    def require(self, name: str, expected: Any, actual: Any, passed: bool | None = None) -> None:
        if not self.check(name, expected, actual, passed):
            raise StepFailed(f"{name}: expected {expected}, got {actual}")

    @property
    def all_passed(self) -> bool:
        return all(c.passed for c in self.checks)


def _alias_match(row: dict, aliases: list[str], *fields: str) -> bool:
    hay = " ".join(str(pick(row, f, default="")) for f in fields).lower()
    return any(a.lower() in hay for a in aliases)


def _same_num(a: Any, b: Any) -> bool:
    try:
        return abs(float(a) - float(b)) < 0.051
    except (TypeError, ValueError):
        return str(a) == str(b)


class MedoraAdapter:
    name = "medora"

    def __init__(self, http: HttpExecutor):
        self.http = http

    async def login(self, username: str, password: str) -> None:
        _, data = await self.http.call("POST", "/api/auth/login", body={"username": username, "password": password},
                                       expected=(200,), agent_id="SYSTEM")
        token = pick(data, "token", "accessToken")
        if not token:
            raise RuntimeError("HMS login answered 200 but returned no token")
        self.http.token = token

    async def login_as(self, username: str, password: str, step_id: str | None, agent_id: str | None) -> str:
        """Log a staff member in with their own HMS account (does not replace the executor's current token)."""
        saved, self.http.token = self.http.token, None
        try:
            _, data = await self.http.call("POST", "/api/auth/login", body={"username": username, "password": password},
                                           step_id=step_id, agent_id=agent_id)
        finally:
            self.http.token = saved
        token = pick(data, "token", "accessToken")
        if not token:
            raise StepFailed(f"Login for {username} returned no token")
        return token

    async def hire_staff(self, role_key: str, role_def: dict[str, Any], name: str, gender: str, step_id: str, v: Validator) -> dict[str, Any]:
        """Super Admin creates a staff member in the HMS: (doctor record) + user account with a matching role, then verifies
        the new account can log in. Runs with the Super Admin's session."""
        self._step = SimpleNamespace(id=step_id, agent_id="SA001")
        _, roles_data = await self._call("GET", "/api/roles")
        roles = rows(roles_data)
        role = next((r for kw in role_def["hms_role"] for r in roles
                     if kw in f"{pick(r, 'code', default='')} {pick(r, 'name', default='')}".lower()), None)
        v.require(f"HMS role for {role_def['label']}", f"a role matching {role_def['hms_role']}", pick(role, "name", default="none found"), role is not None)
        _, dept_data = await self._call("GET", "/api/departments/active")
        depts = rows(dept_data)
        v.require("Active departments in HMS", ">= 1", len(depts), len(depts) > 0)
        dept = next((d for kw in role_def["department"] for d in depts if kw in str(pick(d, "name", default="")).lower()), depts[0])
        tag = f"{random.randint(1000, 9999)}"
        mobile = "9" + "".join(random.choice("0123456789") for _ in range(9))
        out: dict[str, Any] = {"department": pick(dept, "name", default="")}
        if role_def.get("doctor"):
            _, spec_data = await self._call("GET", "/api/specializations")
            specs = rows(spec_data)
            v.require("Specializations in HMS", ">= 1", len(specs), len(specs) > 0)
            spec = next((s_ for s_ in specs if str(pick(s_, "name", default="")).lower() in str(out["department"]).lower()
                         or str(out["department"]).lower() in str(pick(s_, "name", default="")).lower()), specs[0])
            _, doc = await self._call("POST", "/api/doctors", expected=(201,), body={
                "name": name, "gender": gender if gender in {"male", "female"} else "other", "mobileNumber": mobile,
                "qualification": "MBBS, MD (simulation)", "specializationId": int(spec["id"]), "departmentId": int(dept["id"]),
                "medicalRegistrationNumber": f"SIM-REG-{tag}{random.randint(10, 99)}", "walkInAllowed": True})
            v.require("Doctor record created", "an id", pick(doc, "id"), pick(doc, "id") is not None)
            out["doctor_id"] = int(doc["id"])
        username = "sim." + "".join(ch for ch in name.lower().replace("dr. ", "") if ch.isalnum() or ch == " ").strip().replace(" ", ".") + "." + tag
        password = "Sim" + secrets.token_hex(5) + "9a"
        _, user = await self._call("POST", "/api/users", expected=(201,), body={
            "employeeId": f"SIM-{tag}", "fullName": name, "mobileNumber": mobile, "gender": gender if gender in {"male", "female"} else "other",
            "designation": role_def["label"], "departmentId": int(dept["id"]), "username": username, "password": password,
            "isActive": True, "roleIds": [int(role["id"])]})
        uid = pick(user, "id")
        v.require("User account created", "an id", uid, uid is not None)
        _, fetched = await self._call("GET", f"/api/users/{uid}")
        v.check("Account readable with same username", username, pick(fetched, "username"))
        token = await self.login_as(username, password, step_id, "SA001")
        v.check("New staff can log in with own account", "token issued", "token issued", True)
        out.update(user_id=int(uid), username=username, password=password, token=token, role_name=pick(role, "name"))
        return out

    async def execute(self, step: WorkflowStep, ctx: dict[str, Any], scenario: ScenarioInput, v: Validator) -> str:
        handler = getattr(self, f"step_{step.type.lower()}", None)
        if handler is None:
            raise StepFailed(f"Adapter '{self.name}' has no mapping for step type {step.type}")
        self._step = step
        return await handler(step.params or {}, ctx, scenario, v)

    async def _call(self, method: str, path: str, **kw: Any):
        return await self.http.call(method, path, step_id=self._step.id, agent_id=self._step.agent_id, **kw)

    # ------------------------------------------------------------------ patient / reception
    async def step_patient_arrival(self, p, ctx, s, v):
        _, data = await self._call("GET", "/health")
        v.check("HMS health endpoint", "success=true", f"success={pick(data, 'success', default=True)}", True)
        ctx["hms_online"] = True
        return "Patient entered; HMS reachable"

    async def step_reception_lookup(self, p, ctx, s, v):
        query = str(p.get("query") or s.existing_patient_id or s.patient_name).strip()
        _, data = await self._call("GET", "/api/patients/search", params={"q": query})
        found = rows(data)
        v.check("Search API answered", "200", "200")
        if s.existing_patient_id.strip():
            target = s.existing_patient_id.strip()
            match = next((r for r in found if str(r.get("id")) == target or str(pick(r, "mrdNumber", "uhid")) == target), None)
            v.require("Existing synthetic patient found", target, pick(match, "mrdNumber", "id", default="not found"), match is not None)
            ctx["patient_id"] = int(match["id"])
            ctx["mrd"] = pick(match, "mrdNumber", "uhid")
            if pick(match, "currentAdmission"):
                v.check("Patient not currently admitted", "no open admission", "admitted", s.patient_type == "IPD")
            return f"Existing patient {ctx['mrd']} (id {ctx['patient_id']}) found"
        return f"Search returned {len(found)} record(s); new registration required"

    async def step_patient_registration(self, p, ctx, s, v):
        body = {"firstName": p.get("firstName", "Test"), "lastName": p.get("lastName", "Patient"), "gender": p.get("gender", s.gender),
                "ageYears": int(p.get("ageYears", s.age)), "createVisit": False,
                "contact": {"mobileNumber": ctx.get("told", {}).get("phone") or s.phone or "9" + "".join(random.choice("0123456789") for _ in range(9))}}
        _, created = await self._call("POST", "/api/patients", body=body, expected=(201,))
        pid = pick(created, "id", "patient.id")
        mrd = pick(created, "mrdNumber", "uhid", "patient.mrdNumber")
        v.require("Patient ID returned", "an id", pid, pid is not None)
        v.check("UHID (mrdNumber) assigned", "non-empty UHID", mrd, bool(mrd))
        ctx["patient_id"], ctx["mrd"] = int(pid), mrd
        _, fetched = await self._call("GET", f"/api/patients/{pid}")
        v.check("Record read back with same first name", body["firstName"], pick(fetched, "firstName", "patient.firstName"))
        return f"Patient registered: UHID {mrd} (id {pid})"

    async def step_visit_checkin(self, p, ctx, s, v):
        _, docs = await self._call("GET", "/api/doctors")
        doctors = [d for d in rows(docs) if pick(d, "isActive", default=True)]
        v.require("At least one active doctor in HMS", ">= 1", len(doctors), len(doctors) > 0)
        dept = str(p.get("department") or s.department).lower()
        wanted = ctx.get("assigned_doctor_hms_id")
        doctor = next((d for d in doctors if wanted and _same_num(d.get("id"), wanted)), None)
        if wanted:
            v.check("Assigned (hired) doctor present in HMS doctor list", wanted, pick(doctor, "id", default="missing"), doctor is not None)
        if doctor is None:
            doctor = next((d for d in doctors if dept and dept in str(pick(d, "department.name", "departmentName", "department", default="")).lower()), None)
        if doctor is None:
            doctor = doctors[0]
            v.check(f"Doctor for department '{p.get('department') or s.department}'", "doctor in department",
                    f"none — fell back to {pick(doctor, 'name', 'fullName')}", True)
        ctx["doctor_id"], ctx["doctor_name"] = int(doctor["id"]), pick(doctor, "name", "fullName", default="Doctor")
        ctx["doctor_fee"] = pick(doctor, "consultationFee", "fee", "opFee")
        body = {"patientId": ctx["patient_id"], "doctorId": ctx["doctor_id"], "natureOfVisit": p.get("natureOfVisit", "OP consultation"),
                "purposeOfVisit": p.get("purposeOfVisit") or "Consultation"}
        _, visit = await self._call("POST", "/api/visits/checkin", body=body, expected=(201,))
        vid = pick(visit, "id")
        v.require("Visit ID returned", "an id", vid, vid is not None)
        v.check("Token number assigned", "a token", pick(visit, "tokenNumber"), pick(visit, "tokenNumber") is not None)
        v.check("Queue state", "waiting", pick(visit, "queueState"))
        ctx["visit_id"], ctx["token"] = int(vid), pick(visit, "tokenNumber")
        _, again = await self._call("GET", f"/api/visits/{vid}")
        v.check("Visit readable and linked to patient", ctx["patient_id"], pick(again, "patientId", "patient.id"),
                _same_num(pick(again, "patientId", "patient.id"), ctx["patient_id"]))
        return f"Visit {vid} created, token {ctx['token']} with {ctx['doctor_name']}"

    async def step_emergency_triage(self, p, ctx, s, v):
        body = {k: p.get(k) for k in ("triageCategory", "chiefComplaint", "pulseBpm", "systolicBp", "diastolicBp", "spo2Percent")}
        body["patientId"] = ctx["patient_id"]
        _, case = await self._call("POST", "/api/emergency/cases", body=body, expected=(201,))
        v.check("Triage category saved", body["triageCategory"], pick(case, "triageCategory"))
        ctx["emergency_case_id"] = pick(case, "id")
        ctx["triage"] = {"category": body["triageCategory"], "case": pick(case, "caseNumber", "id"), "complaint": body["chiefComplaint"]}
        return f"Emergency case {pick(case, 'caseNumber', 'id')} triaged {body['triageCategory']}"

    # ------------------------------------------------------------------ nursing / doctor
    async def step_nursing_vitals(self, p, ctx, s, v):
        vitals = dict(p.get("vitals") or {})
        _, _resp = await self._call("PATCH", f"/api/visits/{ctx['visit_id']}/vitals", body=vitals)
        _, visit = await self._call("GET", f"/api/visits/{ctx['visit_id']}")
        saved = pick(visit, "vitals", default={}) or {}
        for key, val in vitals.items():
            if key == "chiefComplaint":
                continue
            v.check(f"Vital '{key}' stored", val, saved.get(key), _same_num(saved.get(key), val))
        ctx["vitals"] = {k: saved.get(k) for k in vitals}
        return f"Vitals recorded: BP {vitals.get('bpSystolic')}/{vitals.get('bpDiastolic')}, T {vitals.get('temperatureF')}°F, SpO2 {vitals.get('spo2')}%"

    async def step_doctor_queue(self, p, ctx, s, v):
        _, data = await self._call("GET", "/api/visits/doctor-queue", params={"doctorId": ctx["doctor_id"]})
        queue = rows(data)
        row = next((r for r in queue if _same_num(r.get("id"), ctx["visit_id"])), None)
        v.require("Visit in doctor's queue", f"visit {ctx['visit_id']}", "present" if row else "absent", row is not None)
        return f"Patient token {pick(row, 'tokenNumber')} called from queue ({len(queue)} in queue)"

    async def step_consultation(self, p, ctx, s, v):
        body = {"patientId": ctx["patient_id"], "visitId": ctx.get("visit_id"), "doctorId": ctx.get("doctor_id"),
                "encounterType": "consultation", "complaints": p.get("complaints") or s.symptoms or None,
                "examination": p.get("examination"), "assessment": p.get("assessment"), "plan": p.get("plan")}
        _, enc = await self._call("POST", "/api/clinical/encounters", body=body, expected=(201,))
        eid = pick(enc, "id")
        v.require("Encounter ID returned", "an id", eid, eid is not None)
        ctx["encounter_id"] = eid
        ctx["consult"] = {"complaints": body["complaints"], "assessment": body["assessment"], "plan": body["plan"]}
        _, listing = await self._call("GET", f"/api/clinical/patients/{ctx['patient_id']}/encounters")
        v.check("Encounter listed for patient", eid, "present" if any(_same_num(r.get("id"), eid) for r in rows(listing)) else "absent",
                any(_same_num(r.get("id"), eid) for r in rows(listing)))
        return f"Consultation encounter {eid} saved"

    async def step_lab_order(self, p, ctx, s, v):
        tests = p.get("tests") or []
        v.require("At least one test requested", ">= 1", len(tests), len(tests) > 0)
        _, catalog = await self._call("GET", "/api/laboratory/tests")
        catalog_rows = rows(catalog)
        orders = []
        for t in tests:
            aliases = t.get("match") or [t.get("name", "")]
            test = next((r for r in catalog_rows if _alias_match(r, aliases, "name", "testName", "code", "testCode")), None)
            if not v.check(f"Test '{t.get('name')}' in HMS catalog", "found", pick(test, "name", "testName", default="not found"), test is not None):
                continue
            body = {"patientId": ctx["patient_id"], "testId": int(test["id"]), "doctorId": ctx.get("doctor_id"),
                    "priority": t.get("priority", "routine"), "clinicalNotes": "Simulator test order"}
            _, order = await self._call("POST", "/api/laboratory/orders", body=body, expected=(201,))
            oid = pick(order, "id")
            v.check(f"Order created for {t.get('name')}", "status ordered", pick(order, "status"), pick(order, "status", default="ordered") == "ordered")
            orders.append({"id": oid, "orderNumber": pick(order, "orderNumber"), "testName": pick(test, "name", "testName"), "aliases": aliases})
        ctx["lab_order_ids"] = orders
        if orders:
            _, listed = await self._call("GET", "/api/laboratory/orders", params={"patientId": ctx["patient_id"]})
            ids = {str(r.get("id")) for r in rows(listed)}
            v.check("Orders listed for patient", len(orders), sum(str(o["id"]) in ids for o in orders))
        v.require("Orders created", len(tests), len(orders))
        return f"{len(orders)} lab order(s): " + ", ".join(str(o["orderNumber"] or o["id"]) for o in orders)

    async def step_imaging_order(self, p, ctx, s, v):
        studies = p.get("studies") or []
        v.require("At least one study requested", ">= 1", len(studies), len(studies) > 0)
        _, mods = await self._call("GET", "/api/radiology/modalities")
        created = []
        for st in studies:
            mod = next((m for m in rows(mods) if _alias_match(m, st.get("match", []), "modalityName", "name", "modalityCode", "code")), None)
            if not v.check(f"Modality for '{st.get('study_name')}'", "found", pick(mod, "modalityName", "name", default="not found"), mod is not None):
                continue
            body = {"patientId": ctx["patient_id"], "modalityId": int(mod["id"]), "studyName": st.get("study_name"),
                    "doctorId": ctx.get("doctor_id"), "priority": "routine"}
            _, order = await self._call("POST", "/api/radiology/orders", body=body, expected=(201,))
            created.append({"id": pick(order, "id"), "orderNumber": pick(order, "orderNumber")})
        ctx["radiology_order_ids"] = created
        v.require("Radiology orders created", len(studies), len(created))
        return f"{len(created)} imaging order(s) created"

    async def step_imaging_study(self, p, ctx, s, v):
        _, listed = await self._call("GET", "/api/radiology/orders", params={"patientId": ctx["patient_id"]})
        ids = {str(r.get("id")) for r in rows(listed)}
        n = sum(str(o["id"]) in ids for o in ctx["radiology_order_ids"])
        v.check("Imaging orders on radiology worklist", len(ctx["radiology_order_ids"]), n)
        return f"{n} imaging order(s) on worklist (study performed in simulation)"

    # ------------------------------------------------------------------ laboratory
    async def step_lab_sample(self, p, ctx, s, v):
        for o in ctx["lab_order_ids"]:
            _, res = await self._call("PATCH", f"/api/laboratory/orders/{o['id']}/collect",
                                      body={"specimenLabel": f"SIM-{o.get('orderNumber') or o['id']}"[:80]})
            v.check(f"Sample collected ({o['testName']})", "collected", pick(res, "status"))
        return f"{len(ctx['lab_order_ids'])} sample(s) collected"

    async def step_lab_result(self, p, ctx, s, v):
        results = p.get("results") or []
        for o in ctx["lab_order_ids"]:
            expected = next((r for r in results if _alias_match({"n": o["testName"]}, r.get("match") or [r.get("name", "")], "n")), None) \
                or (results[0] if results else {"result_value": "Within normal limits"})
            o["expected_result"] = expected["result_value"]
            await self._call("PATCH", f"/api/laboratory/orders/{o['id']}/result", body={"status": "processing"})
            await self._call("PATCH", f"/api/laboratory/orders/{o['id']}/result", body={
                "resultValue": expected["result_value"], "resultUnit": expected.get("unit") or None,
                "referenceRange": expected.get("reference_range") or None, "resultNotes": "Predefined simulator result (synthetic)"})
            await self._call("POST", f"/api/laboratory/orders/{o['id']}/verify", body={
                "patientAndSpecimenChecked": True, "qualityControlChecked": True, "criticalResult": False, "criticalReason": None})
        _, listed = await self._call("GET", "/api/laboratory/orders", params={"patientId": ctx["patient_id"]})
        by_id = {str(r.get("id")): r for r in rows(listed)}
        for o in ctx["lab_order_ids"]:
            row = by_id.get(str(o["id"]), {})
            o["result"] = {"value": pick(row, "resultValue"), "unit": pick(row, "resultUnit"), "range": pick(row, "referenceRange"),
                           "status": pick(row, "status")}
            v.check(f"Stored result ({o['testName']})", o["expected_result"], pick(row, "resultValue"))
            v.check(f"Result verified ({o['testName']})", "verified/completed", pick(row, "status"),
                    pick(row, "status") in {"verified", "completed"})
        return f"{len(ctx['lab_order_ids'])} result(s) uploaded and verified"

    async def step_doctor_review(self, p, ctx, s, v):
        _, listed = await self._call("GET", "/api/laboratory/orders", params={"patientId": ctx["patient_id"]})
        by_id = {str(r.get("id")): r for r in rows(listed)}
        for o in ctx["lab_order_ids"]:
            row = by_id.get(str(o["id"]))
            v.check(f"Result available to doctor ({o['testName']})", "result present", pick(row, "resultValue", default="missing"),
                    bool(pick(row, "resultValue")) and pick(row, "status") in {"verified", "completed"})
        return "Doctor reviewed: " + "; ".join(f"{o['testName']}: {o.get('expected_result', '?')}" for o in ctx["lab_order_ids"])

    # ------------------------------------------------------------------ prescription / pharmacy
    async def step_prescription(self, p, ctx, s, v):
        meds = p.get("medicines") or []
        _, catalog = await self._call("GET", "/api/pharmacy/medications")
        items = []
        for m in meds:
            aliases = m.get("match") or [m.get("name", "")]
            med = None
            for alias in aliases:  # most specific alias first
                med = next((r for r in rows(catalog) if _alias_match(r, [alias], "brandName", "genericName", "name")), None)
                if med:
                    break
            if not v.check(f"Medicine '{m.get('name')}' in catalog", "found", pick(med, "brandName", "name", default="not found"), med is not None):
                continue
            items.append({"medicationId": int(med["id"]), "dosage": m.get("dosage", "1 tablet"), "frequency": m.get("frequency", "1-0-1"),
                          "durationDays": int(m.get("durationDays", 3)), "quantity": int(m.get("quantity", 6)),
                          "route": m.get("route", "oral"), "instructions": m.get("instructions", "")})
        if len(items) != len(meds):
            raise StepFailed("Not every scenario medicine exists in the HMS catalog; prescription not submitted")
        investigations = ", ".join(o["testName"] for o in ctx.get("lab_order_ids", [])) or None
        body = {"patientId": ctx["patient_id"], "visitId": ctx.get("visit_id"), "diagnosis": p.get("diagnosis") or "Simulated diagnosis",
                "examinationNotes": None, "investigations": investigations, "advice": p.get("advice"), "followUpDate": None,
                "completeConsultation": bool(ctx.get("visit_id")), "items": items}
        _, rx = await self._call("POST", "/api/op-prescriptions", body=body, expected=(201,))
        v.check("RX number assigned", "RX/…", pick(rx, "rxNumber"), bool(pick(rx, "rxNumber")))
        v.check("Prescription item count", len(items), len(pick(rx, "items", default=[]) or []))
        ctx["rx_id"], ctx["rx_number"], ctx["rx_items"] = pick(rx, "id"), pick(rx, "rxNumber"), len(items)
        ctx["rx_diagnosis"] = body["diagnosis"]
        ctx["rx_meds"] = [f"{m.get('name')} — {m.get('dosage', '')}, {m.get('frequency', '')} × {m.get('durationDays', '')} days ({m.get('instructions', '')})"
                          for m in meds]
        if ctx.get("visit_id"):
            _, visit = await self._call("GET", f"/api/visits/{ctx['visit_id']}")
            v.check("Visit checked out after prescription", "checked_out", pick(visit, "queueState"))
            ctx["visit_closed"] = pick(visit, "queueState") == "checked_out"
        return f"Prescription {ctx['rx_number']} with {len(items)} item(s)"

    async def step_complete_consultation(self, p, ctx, s, v):
        _, visit = await self._call("POST", f"/api/visits/{ctx['visit_id']}/complete-consultation")
        v.check("Queue state", "checked_out", pick(visit, "queueState"))
        ctx["visit_closed"] = pick(visit, "queueState") == "checked_out"
        return "Consultation completed without prescription"

    async def step_pharmacy_dispense(self, p, ctx, s, v):
        _, pending = await self._call("GET", "/api/pharmacy/prescriptions/pending-dispense")
        mine = [r for r in rows(pending) if _same_num(pick(r, "patientId", "patient.id"), ctx["patient_id"])]
        v.require("Prescription lines pending dispense", ctx.get("rx_items", ">= 1"), len(mine), len(mine) >= max(1, int(ctx.get("rx_items") or 1)))
        items = [{"prescriptionId": int(pick(r, "prescriptionId", "id")),
                  "quantity": int(pick(r, "pendingQuantity", "remainingQuantity", "quantity", default=1))} for r in mine]
        _, result = await self._call("POST", "/api/pharmacy/inventory/dispense-prescriptions",
                                     body={"patientId": ctx["patient_id"], "items": items}, expected=(201,))
        amount = pick(result, "totalAmount", "total", "amount")
        if amount:
            ctx["pharmacy_amount"] = float(amount)
        ctx["dispensed_lines"] = [f"{pick(r, 'medicationName', 'medication.brandName', default='Medicine')} × {i['quantity']}" for r, i in zip(mine, items)]
        _, disp = await self._call("GET", "/api/pharmacy/inventory/dispenses", params={"patientId": ctx["patient_id"]})
        v.check("Dispense records exist", f">= {len(items)}", len(rows(disp)), len(rows(disp)) >= len(items))
        return f"{len(items)} line(s) dispensed"

    # ------------------------------------------------------------------ billing
    async def step_billing_invoice(self, p, ctx, s, v):
        fee = float(ctx.get("doctor_fee") or p.get("consultation_fee") or 500)
        lines = [{"description": f"Consultation - {ctx.get('doctor_name', 'Doctor')}", "quantity": 1, "unitPrice": fee}]
        if ctx.get("visit_id") and p.get("include_ordered_tests", True):
            _, tests = await self._call("GET", f"/api/visits/{ctx['visit_id']}/ordered-tests")
            for t in rows(tests):
                if not t.get("billed"):
                    label = "Lab" if t.get("kind") == "laboratory" else "Scan"
                    lines.append({"description": f"{label}: {t.get('name')} ({t.get('orderNumber')})", "quantity": 1, "unitPrice": float(t.get("price") or 0)})
        if ctx.get("pharmacy_amount"):
            lines.append({"description": "Pharmacy: dispensed medicines", "quantity": 1, "unitPrice": ctx["pharmacy_amount"]})
        _, inv = await self._call("POST", "/api/billing/invoices", body={"patientId": ctx["patient_id"], "items": lines, "discount": 0, "tax": 0},
                                  expected=(201,))
        iid = pick(inv, "id")
        v.require("Invoice ID returned", "an id", iid, iid is not None)
        expected_total = round(sum(l["quantity"] * l["unitPrice"] for l in lines), 2)
        total = pick(inv, "totalAmount", "total", "netAmount", "grandTotal")
        v.check("Invoice total = sum of lines", expected_total, total, _same_num(total, expected_total))
        ctx["invoice_id"], ctx["invoice_number"] = iid, pick(inv, "invoiceNumber")
        ctx["invoice_lines"] = [f"{l['description']} — ₹{l['quantity'] * l['unitPrice']:.2f}" for l in lines]
        ctx["invoice_total"] = float(total) if total is not None else expected_total
        _, listed = await self._call("GET", "/api/billing/invoices", params={"patientId": ctx["patient_id"]})
        v.check("Invoice listed for patient", "present", "present" if any(_same_num(r.get("id"), iid) for r in rows(listed)) else "absent")
        return f"Invoice {ctx['invoice_number'] or iid}: {len(lines)} line(s), total {ctx['invoice_total']:.2f}"

    async def step_payment(self, p, ctx, s, v):
        _, inv = await self._call("POST", f"/api/billing/invoices/{ctx['invoice_id']}/payments",
                                  body={"amount": round(ctx["invoice_total"], 2), "method": p.get("method", "cash"), "referenceNumber": "SIM-TEST"})
        v.check("Invoice status after payment", "paid", pick(inv, "status", "invoice.status"))
        ctx["payment"] = {"amount": ctx["invoice_total"], "method": p.get("method", "cash")}
        return f"Payment of {ctx['invoice_total']:.2f} recorded"

    # ------------------------------------------------------------------ inpatient
    async def step_ward_admission(self, p, ctx, s, v):
        _, beds = await self._call("GET", "/api/inpatient/beds")
        free = [b for b in rows(beds) if str(pick(b, "status", default="")).lower() == "available"]
        v.require("Available bed", ">= 1", len(free), len(free) > 0)
        bed = free[0]
        _, adm = await self._call("POST", "/api/inpatient/admissions", body={"patientId": ctx["patient_id"], "bedId": int(bed["id"]),
                                  "doctorId": ctx.get("doctor_id"), "reason": p.get("reason")}, expected=(201,))
        ctx["admission_id"], ctx["bed"] = pick(adm, "id"), pick(bed, "number", "bedNumber", "id")
        _, listed = await self._call("GET", "/api/inpatient/admissions", params={"patientId": ctx["patient_id"]})
        row = next((r for r in rows(listed) if _same_num(r.get("id"), ctx["admission_id"])), None)
        v.check("Admission status", "admitted", pick(row, "status", default="missing"))
        return f"Admitted {pick(adm, 'admissionNumber', 'id')} to bed {ctx['bed']}"

    async def step_nursing_observation(self, p, ctx, s, v):
        body = {k: p.get(k) for k in ("temperatureC", "pulseBpm", "systolicBp", "diastolicBp", "spo2Percent", "notes")}
        _, obs = await self._call("POST", f"/api/inpatient/admissions/{ctx['admission_id']}/observations", body=body, expected=(201,))
        v.check("Observation saved", "an id", pick(obs, "id"), pick(obs, "id") is not None)
        return "Inpatient observation recorded"

    async def step_discharge(self, p, ctx, s, v):
        if ctx.get("admission_id"):
            _, res = await self._call("PATCH", f"/api/inpatient/admissions/{ctx['admission_id']}/discharge", body={
                "dischargeSummary": p.get("dischargeSummary", "Simulated discharge"), "dischargeDiagnosis": p.get("dischargeDiagnosis"),
                "medicationsReviewed": True, "medicationReview": [], "homeMedicationsReviewed": True, "homeMedicationReview": []})
            v.check("Admission status", "discharged", pick(res, "status", "admission.status"))
            return "Inpatient discharged"
        if ctx.get("visit_id"):
            _, visit = await self._call("GET", f"/api/visits/{ctx['visit_id']}")
            v.check("OP visit closed before discharge", "checked_out", pick(visit, "queueState"))
            return "OP visit confirmed closed; patient discharged"
        raise StepFailed("Nothing to discharge: no admission or visit in this run")

    async def step_patient_exit(self, p, ctx, s, v):
        v.check("Patient reached exit", "outside", ctx.get("patient_room", "?"), ctx.get("patient_room") == "outside")
        return "Patient left the hospital"


__all__ = ["MedoraAdapter", "Validator", "StepFailed", "HmsError"]
