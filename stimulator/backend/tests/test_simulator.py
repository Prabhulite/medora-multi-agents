import time

import httpx
import pytest

from app.connectors.base import mask
from app.hospital_map import get_map
from app.interpreter import interpret_rules
from app.models import ScenarioInput

EXAMPLE = ("A 45-year-old male patient arrives at the hospital with fever and headache. He has no appointment. The receptionist must "
           "register the patient as a walk-in. The patient should wait for the general physician. The doctor must review the patient, "
           "record simulated consultation notes, and request a laboratory test according to this scenario. The nurse must record simulated "
           "vital signs. The laboratory technician must process the simulated test and update the results. The doctor should review the "
           "results. The pharmacy agent should process the simulated prescription. The billing agent should generate the invoice. Finally, "
           "the patient should complete the workflow and leave the hospital.")


def scenario(**overrides) -> ScenarioInput:
    base = dict(title="Fever walk-in", test_case_id="TC-001", patient_name="Ravi Synthetic", age=45, gender="male",
                symptoms="Fever and headache", description=EXAMPLE, department="General Medicine")
    base.update(overrides)
    return ScenarioInput(**base)


# ------------------------------------------------------------------ unit
def test_every_spot_reachable_from_spawn():
    m = get_map()
    for room in m.rooms.values():
        for kind in ("desk", "patient"):
            assert m.find_path(m.spawn, m.spot(room["id"], kind))[-1] == m.spot(room["id"], kind)
        for seat in room.get("seats", []) + room.get("beds", []):
            assert m.find_path(m.spawn, tuple(seat))


def test_path_avoids_walls_and_furniture():
    m = get_map()
    path = m.find_path(m.spot("reception", "desk"), m.spot("lab", "desk"))
    assert all(m.is_walkable(t) for t in path)
    assert all(abs(a[0] - b[0]) + abs(a[1] - b[1]) == 1 for a, b in zip(path, path[1:]))


def test_interpreter_example_scenario_uses_roles():
    wf = interpret_rules(scenario())
    types = [s.type for s in wf.steps]
    assert types == ["PATIENT_ARRIVAL", "PATIENT_REGISTRATION", "VISIT_CHECKIN", "NURSING_VITALS", "DOCTOR_QUEUE", "CONSULTATION",
                     "LAB_ORDER", "LAB_SAMPLE", "LAB_RESULT", "DOCTOR_REVIEW", "PRESCRIPTION", "PHARMACY_DISPENSE",
                     "BILLING_INVOICE", "PATIENT_EXIT"]
    agents = {s.type: s.agent_id for s in wf.steps}
    assert agents["PATIENT_REGISTRATION"] == "@receptionist" and agents["CONSULTATION"] == "@doctor" and agents["PATIENT_EXIT"] == "@patient"


def test_masking():
    masked = mask({"username": "a", "password": "p", "contact": {"mobileNumber": "9876543210"}, "items": list(range(9))})
    assert masked["password"] == "***masked***" and masked["contact"]["mobileNumber"] == "***masked***"
    assert len(masked["items"]) == 6


# ------------------------------------------------------------------ helpers
def client(base_url):
    return httpx.Client(base_url=base_url, timeout=30)


def fresh(c, auto_approve=True):
    c.post("/api/world/reset")
    c.put("/api/world/settings", json={"auto_approve_hiring": auto_approve, "approve_hms_writes": False})
    c.post("/api/world/control", json={"action": "speed", "speed": 20})


def wait_run(c, rid, timeout=180):
    deadline = time.time() + timeout
    while time.time() < deadline:
        run = c.get(f"/api/runs/{rid}").json()
        if run["status"] not in {"running", "paused", "pending"}:
            return run
        time.sleep(0.3)
    pytest.fail("run did not finish")


def by_type(run):
    steps = {s["id"]: s["type"] for s in run["workflow"]["steps"]}
    return {steps.get(r["step_id"], r["step_id"]): r for r in run["results"]}


def run_scenario(base_url, s: ScenarioInput, edit=None, reset=True) -> dict:
    with client(base_url) as c:
        if reset:
            fresh(c)
        wf = c.post("/api/interpret", json={"input": s.model_dump(), "mode": "rules"}).json()
        if edit:
            edit(wf)
        sid = c.post("/api/scenarios", json={"input": s.model_dump(), "workflow": wf}).json()["id"]
        rid = c.post("/api/runs", json={"scenario_id": sid}).json()["id"]
        return wait_run(c, rid)


# ------------------------------------------------------------------ end to end against the mock HMS
def test_full_journey_hires_staff_and_passes(base_url):
    run = run_scenario(base_url, scenario())
    failed = [(r["step_id"], r["title"], r["error"]) for r in run["results"] if r["status"] != "PASS"]
    assert not failed, failed
    assert run["overall"] == "PASS"
    hires = [r for r in run["results"] if r["step_id"].startswith("H")]
    assert {h["title"].split(" (")[0] for h in hires} == {"Hire Doctor", "Hire Receptionist", "Hire Nurse", "Hire Lab Technician",
                                                         "Hire Pharmacist", "Hire Billing Executive"}
    assert all(c["ok"] for c in run["api_calls"])
    # staff used their OWN accounts: each non-admin agent logged in itself
    logins = [c for c in run["api_calls"] if c["endpoint"] == "/api/auth/login"]
    assert len(logins) >= 7  # super admin + one per hire
    # documents the patient received, built from HMS data
    titles = [d["title"] for d in run["documents"]]
    for t in ("Patient Registration Card", "OP Token Slip", "Laboratory Report (verified)", "Prescription", "Invoice"):
        assert t in titles, titles
    assert any(line["speaker_id"] == run["patient_agent_id"] for line in run["conversation"]), "patient answered questions"
    assert any("mobile number" in line["text"].lower() for line in run["conversation"])
    with client(base_url) as c:
        staff = c.get("/api/config").json()["staff"]
        assert len(staff) == 6 and all("hms_password" not in s for s in staff)
        rep = c.get(f"/api/runs/{run['id']}/report").json()
        assert rep["passed"] == len(run["results"])
        assert "<table>" in c.get(f"/api/runs/{run['id']}/report.html").text
        assert c.get("/api/world/report").json()["staff_count"] == 6


def test_denied_hiring_blocks_steps(base_url):
    with client(base_url) as c:
        fresh(c, auto_approve=False)
        out = c.post("/api/world/patients", json={"name": "Deny Test", "reason": "Fever since 2 days", "age": 30,
                                                  "mobile": "9876500001", "address": "1, Test Street"}).json()
        deadline = time.time() + 30
        pending = []
        while time.time() < deadline and not pending:
            pending = [a for a in c.get("/api/world").json()["approvals"] if a["status"] == "pending"]
            time.sleep(0.2)
        assert pending and pending[0]["kind"] == "hire" and "Receptionist" in pending[0]["title"]
        c.post(f"/api/world/approvals/{pending[0]['id']}", json={"approve": False, "note": "not today"})
        # deny every following request too
        for _ in range(200):
            run = c.get(f"/api/runs/{out['run_id']}").json()
            if run["status"] not in {"running", "pending"}:
                break
            for a in c.get("/api/world").json()["approvals"]:
                if a["status"] == "pending":
                    c.post(f"/api/world/approvals/{a['id']}", json={"approve": False})
            time.sleep(0.2)
        t = by_type(run)
        assert t["PATIENT_REGISTRATION"]["status"] == "BLOCKED"
        assert "denied" in (t["H01"]["error"] or "")
        assert run["overall"] == "FAIL"


def test_send_patient_quick_form_and_concurrency(base_url):
    with client(base_url) as c:
        fresh(c)
        a = c.post("/api/world/patients", json={"name": "Asha Menon", "reason": "Cough and fever", "age": 34, "mobile": "9876511111",
                                                "address": "5, Park Avenue, Kochi", "gender": "female"}).json()
        b = c.post("/api/world/patients", json={"name": "Vijay Raj", "reason": "Fell and hurt my wrist", "age": 51,
                                                "mobile": "9876522222", "address": "9, Gandhi Bazaar"}).json()
        assert a["patient_id"] != b["patient_id"]
        ra, rb = wait_run(c, a["run_id"]), wait_run(c, b["run_id"])
        for run in (ra, rb):
            bad = [(r["title"], r["error"]) for r in run["results"] if r["status"] != "PASS"]
            assert not bad, bad
            assert any(d["type"] == "invoice" for d in run["documents"]) and any(d["type"] == "receipt" for d in run["documents"])
        assert "IMAGING_ORDER" in by_type(rb), "injury -> doctor orders an X-ray"
        # both patients shared the same hired receptionist
        assert len([s for s in c.get("/api/config").json()["staff"] if s["role"] == "receptionist"]) == 1
        reg = next(d for d in ra["documents"] if d["type"] == "registration")
        assert reg["fields"]["Address"] == "5, Park Avenue, Kochi"


def test_injected_lab_failure_blocks_dependents(base_url):
    run = run_scenario(base_url, scenario(fault_injection=["LAB_ORDER"]))
    t = by_type(run)
    assert t["LAB_ORDER"]["status"] == "FAIL" and "503" in t["LAB_ORDER"]["error"]
    for s in ("LAB_SAMPLE", "LAB_RESULT", "DOCTOR_REVIEW"):
        assert t[s]["status"] == "BLOCKED", s
    assert t["PRESCRIPTION"]["status"] == "PASS"
    assert run["overall"] == "PARTIAL PASS"


def test_stop_policy_halts(base_url):
    run = run_scenario(base_url, scenario(fault_injection=["VISIT_CHECKIN"], error_policy="stop"))
    statuses = [r["status"] for r in run["results"]]
    i = statuses.index("FAIL")
    assert all(s == "BLOCKED" for s in statuses[i + 1:])
    assert run["overall"] == "FAIL"


def test_unknown_medicine_fails_honestly(base_url):
    def edit(wf):
        rx = next(s for s in wf["steps"] if s["type"] == "PRESCRIPTION")
        rx["params"]["medicines"] = [{"name": "Unobtainium 5 mg", "match": ["unobtainium"], "quantity": 2}]
    t = by_type(run_scenario(base_url, scenario(), edit))
    assert t["PRESCRIPTION"]["status"] == "FAIL"
    assert t["PHARMACY_DISPENSE"]["status"] == "BLOCKED"


@pytest.mark.parametrize("index", [1, 2])
def test_builtin_examples_pass(base_url, index):
    from app.main import EXAMPLES
    run = run_scenario(base_url, EXAMPLES[index])
    failed = [(r["title"], r["error"]) for r in run["results"] if r["status"] != "PASS"]
    assert not failed, failed


def test_commands_human_brain(base_url):
    with client(base_url) as c:
        fresh(c)
        r = c.post("/api/world/agents/SA001/command", json={"text": "what are you doing?"}).json()
        assert r["brain"] == "human" and r["action"] == "status"
        r = c.post("/api/world/agents/SA001/command", json={"text": "hire a pharmacist"}).json()
        assert r["action"] == "hire"
        deadline = time.time() + 60
        while time.time() < deadline and not any(s["role"] == "pharmacist" for s in c.get("/api/config").json()["staff"]):
            time.sleep(0.3)
        staff = [s for s in c.get("/api/config").json()["staff"] if s["role"] == "pharmacist"]
        assert staff, "direct hire command created the pharmacist"
        r = c.post(f"/api/world/agents/{staff[0]['id']}/command", json={"text": "go to the billing"}).json()
        assert r["action"] == "move"
        assert c.post("/api/world/agents/SA001/command", json={"text": "dance"}).json()["action"] == "none"


def test_chat_requires_brain_and_keys_never_leak(base_url):
    with client(base_url) as c:
        view = c.get("/api/ai/settings").json()
        assert view["configured"] is False and "api_key" not in view
        r = c.post("/api/world/agents/SA001/chat", json={"message": "hi"})
        assert r.status_code == 400 and "human brain" in r.json()["detail"]
        assert c.post("/api/world/agents/NOPE/chat", json={"message": "hi"}).status_code == 404
        bad = c.put("/api/world/agents/SA001/key", json={"api_key": "sk-ant-invalid-key-for-test"})
        assert bad.status_code == 400 and "not saved" in bad.json()["detail"]


def test_rbac_wrong_role_gets_403(base_url):
    """A receptionist account must not be able to write prescriptions in the HMS (mock enforces role permissions)."""
    with client(base_url) as c:
        fresh(c)
        c.post("/api/world/agents/SA001/command", json={"text": "hire a receptionist"})
        deadline = time.time() + 60
        while time.time() < deadline and not c.get("/api/config").json()["staff"]:
            time.sleep(0.3)
    from app.world import WORLD
    rec = next(s for s in WORLD.staff.values() if s.role == "receptionist")
    with client(base_url) as c:
        tok = c.post("/mock-hms/api/auth/login", json={"username": rec.hms_username, "password": rec.hms_password}).json()["data"]["token"]
        r = c.post("/mock-hms/api/op-prescriptions", json={"patientId": 1, "diagnosis": "x", "items": []}, headers={"Authorization": f"Bearer {tok}"})
        assert r.status_code == 403


def test_refuses_remote_hms_target():
    from app.config import Settings
    s = Settings(hms_mode="medora", hms_base_url="https://hms.example.com", hms_username="u", hms_password="p")
    assert "not a local/private address" in s.target_problem()
    s.hms_allow_remote = True
    assert s.target_problem() is None
