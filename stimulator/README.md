# Hospital Simulator — automated end-to-end testing for Medora HMS

A 2D virtual hospital in the browser. You write a patient scenario, review the generated workflow, then click **START TEST**. Staff agents walk around the hospital and run each step against the HMS through its REST API. Every call is logged and checked.

This is a separate tool. It does not change `medora-main`, and it never touches Medora's database directly. It only talks to the HMS over HTTP.

## Run it

```powershell
cd stimulator
./start.ps1            # first run: creates the Python venv, npm install, builds the UI
```
Open **http://127.0.0.1:8100**.

To develop the UI with hot reload, keep the backend running and in a second terminal run `cd frontend; npm run dev`. Then open http://localhost:5180.

Tests: `cd backend; .\.venv\Scripts\python.exe -m pytest -q`. These are end-to-end runs against the mock HMS: the full OPD journey, an injected failure, the stop policy, an unknown medicine, and refusal of a remote target.

## Using it
1. **New scenario.** Fill in the form, or click *Load example*. The description is free text.
2. **Interpret scenario.** This builds a workflow preview: steps, the agent for each, rooms, the HMS operations, dependencies and validation checks. Every step can be edited. You can retitle a step, reassign it (only to agents permitted to do that step), reorder, delete, or add one from the catalog. The predefined test data (tests, results, medicines, vitals) can be edited as JSON.
3. **START TEST.** The live dashboard shows the map (scroll to zoom, drag to pan, click an agent or room), pause/resume/stop/reset, speed 1×/2×/5×/10×, patient progress, the activity feed, test results with each check, the API log with masked request and response bodies, and department status.
4. **Report.** Shows PASS / FAIL / PARTIAL PASS with per-step expected vs actual, agent performance and bottlenecks. You can download it as HTML or JSON. The library keeps every past run, and you can tick two runs to **compare** them.

Failure handling for each scenario: **continue** (steps that depend on the failed one become BLOCKED), **stop**, or **retry ×3**. In mock mode, *Inject HMS fault* makes a chosen step's HMS calls return 503, so you can check that failures are reported correctly.

## How "PASS" is decided
A step passes only when both of these hold:
- every HMS call returned the expected HTTP status;
- every validation on the returned data passed. Many steps also read the record back to confirm it was saved. For example, the visit must be `checked_out` after the prescription, the stored lab result must equal the predefined value, and the invoice total must equal the sum of its lines.

Finishing an animation never counts as passing. Steps whose inputs were never produced (for example, no lab order because ordering failed) are **BLOCKED**, and the report says why.

## Connecting to your real Medora (test instance only)
The adapter (`backend/app/connectors/medora_adapter.py`) uses the endpoints and payloads from `medora-main/backend`: routes, zod validators, and `integration/op-workflow.check.ts`. The mock HMS uses the same contract.

1. Start Medora against a **test database**, not the live hospital DB. Per Medora's AGENTS.md, use synthetic data only.
2. Create a test user in Medora with permissions for patients, visits, clinical, laboratory, pharmacy, billing and inpatient.
3. `copy backend\.env.example backend\.env`, then set `HMS_MODE=medora`, `HMS_BASE_URL=http://localhost:5163`, `HMS_USERNAME`, `HMS_PASSWORD`.
4. Restart. The header shows **MEDORA HMS**. Hosts that are not local or on a private network are refused unless `HMS_ALLOW_REMOTE=true`.

Things that can legitimately FAIL against real Medora, and are reported rather than hidden:
- the test names or medicine names in your scenario don't exist in that Medora's catalog;
- pharmacy stock is zero;
- billing payment needs an open cash drawer;
- no ward beds are set up.

## Optional AI interpreter
Set `ANTHROPIC_API_KEY` in `backend/.env` and Claude (`claude-opus-5-5`) interprets scenarios using structured output. Claude can only pick steps from the fixed catalog and pull out test data stated in the scenario. It cannot invent HMS operations. Without a key, or if the call fails, the rule-based interpreter is used and the preview says which one ran.

## Layout
```
stimulator/
  shared/hospital_map.json        rooms, doors, furniture, spots (used by backend A* and the Phaser renderer)
  backend/app/
    main.py                       REST + WebSocket API (also serves the built UI)
    interpreter/                  catalog.py (step types, staff, permissions), rules.py, llm.py (Claude)
    engine/runner.py              simulation engine: movement, timing, execution, validation, error policy
    connectors/base.py            HTTP executor: timing, masking, recording of every call
    connectors/medora_adapter.py  step type -> Medora API calls + validations
    mock_hms/app.py               in-memory mock HMS with Medora's contract (mounted at /mock-hms)
    hospital_map.py               grid + A* pathfinding with collision avoidance
    reports.py, storage.py        reports (HTML/JSON), SQLite scenario library and run history
  frontend/src/                   React + TypeScript + Phaser + Tailwind
```
To support a different HMS, write another adapter with the same `execute(step, ctx, scenario, validator)` interface.
