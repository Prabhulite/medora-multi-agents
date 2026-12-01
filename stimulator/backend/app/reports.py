"""Test report: summary metrics, agent performance, bottlenecks, and a self-contained HTML export."""
from __future__ import annotations

import html
from datetime import datetime
from typing import Any

from .models import Run


def _parse(ts: str | None) -> datetime | None:
    try:
        return datetime.fromisoformat(ts) if ts else None
    except ValueError:
        return None


def build_report(run: Run) -> dict[str, Any]:
    steps = {s.id: s for s in run.workflow.steps}
    counts = {k: 0 for k in ("PASS", "FAIL", "SKIPPED", "BLOCKED", "PENDING", "RUNNING")}
    for r in run.results:
        counts[r.status] = counts.get(r.status, 0) + 1
    start, end = _parse(run.started_at), _parse(run.ended_at)
    agents: dict[str, dict[str, Any]] = {}
    names = {a.id: a.name for a in run.agents}
    for r in run.results:
        a = agents.setdefault(r.agent_id, {"agent_id": r.agent_id, "name": names.get(r.agent_id, r.agent_id), "steps": 0, "passed": 0,
                                           "failed": 0, "blocked": 0, "walk_ms": 0, "api_ms": 0, "total_ms": 0})
        a["steps"] += 1
        a["passed"] += r.status == "PASS"
        a["failed"] += r.status == "FAIL"
        a["blocked"] += r.status == "BLOCKED"
        a["walk_ms"] += r.walk_ms
        a["api_ms"] += r.api_ms
        a["total_ms"] += r.duration_ms
    ran = [r for r in run.results if r.status in {"PASS", "FAIL"}]
    slowest = sorted(ran, key=lambda r: r.duration_ms, reverse=True)[:3]
    bottlenecks = [{"step_id": r.step_id, "title": r.title or (steps[r.step_id].title if r.step_id in steps else r.step_id),
                    "duration_ms": r.duration_ms, "walk_ms": r.walk_ms, "api_ms": round(r.api_ms, 1),
                    "reason": "walking distance" if r.walk_ms > r.api_ms * 3 else "HMS response time"} for r in slowest]
    slow_calls = sorted(run.api_calls, key=lambda c: c.duration_ms, reverse=True)[:5]
    api_errors = [{"step_id": c.step_id, "method": c.method, "endpoint": c.endpoint, "status": c.status, "error": c.error} for c in run.api_calls if not c.ok]
    return {
        "run_id": run.id, "scenario_name": run.scenario_title, "test_case_id": run.test_case_id or "—",
        "patient_id": run.context.get("patient_id"), "uhid": run.context.get("mrd"),
        "hms_mode": run.hms_mode, "hms_target": run.hms_target, "interpreter": run.workflow.interpreter,
        "start_time": run.started_at, "end_time": run.ended_at,
        "total_duration_s": round((end - start).total_seconds(), 1) if start and end else None,
        "total_steps": len(run.results), "passed": counts["PASS"], "failed": counts["FAIL"], "skipped": counts["SKIPPED"],
        "blocked": counts["BLOCKED"], "api_operations": len(run.api_calls), "api_errors": api_errors,
        "slowest_api_calls": [{"endpoint": f"{c.method} {c.endpoint}", "duration_ms": c.duration_ms, "status": c.status} for c in slow_calls],
        "agent_performance": list(agents.values()), "bottlenecks": bottlenecks,
        "overall": run.overall or "INCOMPLETE", "run_status": run.status, "error": run.error,
        "expected_outcomes": run.scenario.expected_outcomes,
        "patient_name": run.scenario.patient_name, "patient_agent_id": run.patient_agent_id,
        "documents": [d.model_dump() for d in run.documents], "conversation": [c.model_dump() for c in run.conversation],
        "steps": [{"test_id": r.test_id, "step_id": r.step_id, "title": r.title or (steps[r.step_id].title if r.step_id in steps else r.step_id),
                   "agent": names.get(r.agent_id, r.agent_id), "operation": r.operation, "expected": r.expected, "actual": r.actual,
                   "api_status": r.api_status, "status": r.status, "duration_ms": r.duration_ms, "error": r.error,
                   "checks": [c.model_dump() for c in r.checks]} for r in run.results],
    }


STATUS_COLORS = {"PASS": "#15803d", "FAIL": "#b91c1c", "BLOCKED": "#a16207", "SKIPPED": "#6b7280", "PENDING": "#6b7280",
                 "PARTIAL PASS": "#a16207", "INCOMPLETE": "#6b7280"}


def render_html(run: Run) -> str:
    r = build_report(run)
    e = html.escape

    def badge(status: str) -> str:
        return f'<span class="b" style="background:{STATUS_COLORS.get(status, "#374151")}">{e(status)}</span>'

    rows = "".join(
        f"<tr><td>{e(s['test_id'])}</td><td>{e(s['title'])}</td><td>{e(s['agent'])}</td><td class='m'>{e(s['operation'])}</td>"
        f"<td>{e(s['expected'])}</td><td>{e(s['actual'] or '')}</td><td>{e(s['api_status'] or '')}</td><td>{badge(s['status'])}</td>"
        f"<td>{s['duration_ms'] / 1000:.1f}s</td></tr>"
        + "".join(f"<tr class='c'><td></td><td colspan='8'>{'✔' if c['passed'] else '✘'} {e(c['name'])} — expected <b>{e(c['expected'])}</b>, "
                  f"got <b>{e(c['actual'])}</b></td></tr>" for c in s["checks"])
        for s in r["steps"])
    calls = "".join(
        f"<tr><td>{e(c.requested_at[11:23])}</td><td>{e(c.step_id or '')}</td><td>{e(c.agent_id or '')}</td><td class='m'>{e(c.method)} {e(c.endpoint)}</td>"
        f"<td>{c.status if c.status is not None else 'ERR'}</td><td>{c.duration_ms:.0f} ms</td><td>{badge('PASS' if c.ok else 'FAIL')}</td>"
        f"<td>{e(c.error or '')}</td></tr>" for c in run.api_calls)
    agents = "".join(f"<tr><td>{e(a['name'])}</td><td>{a['steps']}</td><td>{a['passed']}</td><td>{a['failed']}</td><td>{a['blocked']}</td>"
                     f"<td>{a['walk_ms'] / 1000:.1f}s</td><td>{a['api_ms']:.0f} ms</td></tr>" for a in r["agent_performance"])
    bottlenecks = "".join(f"<li>{e(b['step_id'])} {e(b['title'])}: {b['duration_ms'] / 1000:.1f}s (mostly {e(b['reason'])})</li>" for b in r["bottlenecks"])
    return f"""<!doctype html><html><head><meta charset="utf-8"><title>Test report {e(r['scenario_name'])}</title>
<style>body{{font:14px system-ui,sans-serif;margin:24px;color:#111827}}h1{{margin:0 0 4px}}table{{border-collapse:collapse;width:100%;margin:12px 0 24px}}
td,th{{border-bottom:1px solid #e5e7eb;padding:6px 8px;text-align:left;vertical-align:top}}th{{background:#f3f4f6}}.m{{font-family:ui-monospace,monospace;font-size:12px}}
.b{{color:#fff;border-radius:4px;padding:2px 6px;font-size:12px;font-weight:600}}.c td{{color:#4b5563;font-size:12px;border:none;padding:2px 8px}}
.grid{{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}}.k{{background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:10px}}.k b{{font-size:20px;display:block}}</style>
</head><body><h1>{e(r['scenario_name'])} {badge(r['overall'])}</h1>
<p>Test case {e(r['test_case_id'])} · Run {e(r['run_id'])} · HMS {e(r['hms_mode'].upper())} ({e(r['hms_target'])}) · Patient id {e(str(r['patient_id']))} / UHID {e(str(r['uhid']))}</p>
<p>Start {e(r['start_time'] or '')} · End {e(r['end_time'] or '')} · Duration {r['total_duration_s']} s</p>
{f"<p style='color:#b91c1c'><b>Run error:</b> {e(r['error'])}</p>" if r['error'] else ''}
<div class="grid"><div class="k"><b>{r['total_steps']}</b>Steps</div><div class="k"><b>{r['passed']}</b>Passed</div><div class="k"><b>{r['failed']}</b>Failed</div>
<div class="k"><b>{r['blocked']} / {r['skipped']}</b>Blocked / Skipped</div><div class="k"><b>{r['api_operations']}</b>API operations</div>
<div class="k"><b>{len(r['api_errors'])}</b>API errors</div></div>
<h2>Workflow steps</h2><table><tr><th>Test ID</th><th>Step</th><th>Agent</th><th>Operation</th><th>Expected</th><th>Actual</th><th>API</th><th>Status</th><th>Time</th></tr>{rows}</table>
<h2>Agent performance</h2><table><tr><th>Agent</th><th>Steps</th><th>Pass</th><th>Fail</th><th>Blocked</th><th>Walking</th><th>HMS time</th></tr>{agents}</table>
<h2>Bottlenecks</h2><ul>{bottlenecks or '<li>None</li>'}</ul>
<h2>Expected outcomes (from scenario)</h2><p>{e(r['expected_outcomes'] or '—')}</p>
<h2>API execution log</h2><table><tr><th>Time</th><th>Step</th><th>Agent</th><th>Request</th><th>HTTP</th><th>Duration</th><th>Result</th><th>Error</th></tr>{calls}</table>
<p style="color:#6b7280">Payloads are masked in the JSON export. Generated by the Medora Hospital Simulator.</p></body></html>"""


# ---------------------------------------------------------------------- hospital-wide activity report
def world_report(world: Any) -> dict[str, Any]:
    """What every agent has done since the server started (plus all patients seen)."""
    agents = []
    for a in world.agents.values():
        if a.is_patient:
            continue
        s = a.stats
        agents.append({"id": a.id, "name": a.name, "role": a.role, "department": a.department, "status": a.status,
                       "current_task": a.current_task, "brain": a.brain, "tasks": int(s.get("tasks", 0)), "passed": int(s.get("passed", 0)),
                       "failed": int(s.get("failed", 0)), "lines_spoken": int(s.get("lines", 0)), "api_calls": int(s.get("api_calls", 0)),
                       "walking_s": round(s.get("walk_s", 0), 1), "hires": int(s.get("hires", 0)), "last_said": a.last_said,
                       "recent": a.history[-8:]})
    patients = [{"run_id": j.run.id, "patient": j.patient_name, "reason": j.run.scenario.symptoms, "status": j.run.status,
                 "overall": j.run.overall, "documents": [d.title for d in j.run.documents],
                 "steps_passed": sum(r.status == "PASS" for r in j.run.results), "steps": len(j.run.results)}
                for j in world.journeys.values()]
    return {"generated_at": datetime.now().isoformat(timespec="seconds"), "staff_count": len(world.staff), "agents": agents,
            "patients": patients, "approvals": [a.model_dump() for a in world.approvals],
            "hms_mode": world.snapshot()["hms_mode"]}


def render_world_html(world: Any) -> str:
    r = world_report(world)
    e = html.escape
    agents = "".join(
        f"<tr><td><b>{e(a['name'])}</b><br><small>{e(a['id'])} · {e(a['department'])} · {e(a['brain'])} brain</small></td>"
        f"<td>{e(a['status'])}</td><td>{a['tasks']}</td><td>{a['passed']}</td><td>{a['failed']}</td><td>{a['api_calls']}</td>"
        f"<td>{a['lines_spoken']}</td><td>{a['walking_s']}s</td><td><small>{'<br>'.join(e(h) for h in a['recent'])}</small></td></tr>"
        for a in r["agents"])
    patients = "".join(f"<tr><td>{e(p['patient'])}</td><td>{e(p['reason'])}</td><td>{e(p['status'])} {e(p['overall'] or '')}</td>"
                       f"<td>{p['steps_passed']}/{p['steps']}</td><td>{e(', '.join(p['documents']))}</td></tr>" for p in r["patients"])
    approvals = "".join(f"<tr><td>{e(a['title'])}</td><td>{e(a['status'])}</td><td>{e(a['requested_at'][11:19])}</td><td>{e(a['note'])}</td></tr>"
                        for a in r["approvals"])
    return f"""<!doctype html><html><head><meta charset="utf-8"><title>Hospital activity report</title>
<style>body{{font:14px system-ui,sans-serif;margin:24px;color:#111827}}table{{border-collapse:collapse;width:100%;margin:10px 0 24px}}
td,th{{border-bottom:1px solid #e5e7eb;padding:6px 8px;text-align:left;vertical-align:top}}th{{background:#f3f4f6}}</style></head><body>
<h1>Hospital activity report</h1><p>Generated {e(r['generated_at'])} · {r['staff_count']} staff hired · HMS {e(r['hms_mode'])}</p>
<h2>Staff — what everyone did</h2><table><tr><th>Agent</th><th>Status</th><th>Tasks</th><th>Pass</th><th>Fail</th><th>HMS calls</th><th>Lines spoken</th><th>Walking</th><th>Recent activity</th></tr>{agents}</table>
<h2>Patients</h2><table><tr><th>Patient</th><th>Reason</th><th>Status</th><th>Steps passed</th><th>Documents received</th></tr>{patients}</table>
<h2>Approvals</h2><table><tr><th>Request</th><th>Decision</th><th>Time</th><th>Note</th></tr>{approvals}</table></body></html>"""
