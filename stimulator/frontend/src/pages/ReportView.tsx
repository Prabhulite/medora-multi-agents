import { Fragment, useEffect, useState } from 'react';
import { api } from '../api';
import type { Report } from '../types';
import { Badge, fmtTime, navigate } from '../components/ui';

export function Stat({ label, value, tone = '' }: { label: string; value: React.ReactNode; tone?: string }) {
  return <div className="card px-3 py-2"><div className={`text-xl font-semibold ${tone}`}>{value}</div><div className="text-xs text-slate-500">{label}</div></div>;
}

export function ReportView({ runId }: { runId: string }) {
  const [r, setR] = useState<Report | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => { api.report(runId).then(setR).catch((e) => setErr(String(e))); }, [runId]);
  if (!r) return <div className="p-8 text-slate-500">{err ?? 'Loading report…'}</div>;

  return (
    <div className="h-full overflow-auto">
      <div className="p-4 max-w-6xl mx-auto space-y-4">
        <div className="flex items-start gap-3">
          <div>
            <h1 className="text-xl font-semibold flex items-center gap-2">{r.scenario_name} <Badge status={r.overall} className="!text-sm" /></h1>
            <div className="text-xs text-slate-500">
              Test case <span className="mono">{r.test_case_id}</span> · Run <span className="mono">{r.run_id}</span> · {r.hms_mode.toUpperCase()} HMS <span className="mono">{r.hms_target}</span> · interpreter {r.interpreter}
            </div>
            <div className="text-xs text-slate-500">Patient id {r.patient_id ?? '—'} · UHID {r.uhid ?? '—'} · {fmtTime(r.start_time)} → {fmtTime(r.end_time)}</div>
          </div>
          <div className="ml-auto flex gap-2">
            <button className="btn" onClick={() => navigate('#/')}>Open hospital</button>
            <a className="btn" href={`/api/runs/${r.run_id}/export.json`}>⬇ JSON</a>
            <a className="btn btn-primary" href={`/api/runs/${r.run_id}/report.html`}>⬇ Download report</a>
          </div>
        </div>
        {r.error && <div className="card px-3 py-2 text-sm text-red-700 bg-red-50">{r.error}</div>}

        <div className="grid grid-cols-4 lg:grid-cols-8 gap-2">
          <Stat label="Workflow steps" value={r.total_steps} />
          <Stat label="Passed" value={r.passed} tone="text-green-700" />
          <Stat label="Failed" value={r.failed} tone="text-red-700" />
          <Stat label="Blocked" value={r.blocked} tone="text-amber-700" />
          <Stat label="Skipped" value={r.skipped} tone="text-slate-500" />
          <Stat label="API operations" value={r.api_operations} />
          <Stat label="API errors" value={r.api_errors.length} tone={r.api_errors.length ? 'text-red-700' : ''} />
          <Stat label="Total duration" value={r.total_duration_s != null ? `${r.total_duration_s}s` : '—'} />
        </div>

        <section className="card overflow-hidden">
          <h2 className="px-3 py-2 font-semibold text-sm border-b border-slate-200">Workflow test results</h2>
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-left text-slate-500"><tr>
              <th className="p-2">Test ID</th><th className="p-2">Step</th><th className="p-2">Agent</th><th className="p-2">Expected</th><th className="p-2">Actual</th>
              <th className="p-2">API</th><th className="p-2">Time</th><th className="p-2">Status</th></tr></thead>
            <tbody>
              {r.steps.map((s) => (
                <Fragment key={s.step_id}>
                  <tr className="border-t border-slate-100 cursor-pointer hover:bg-slate-50" onClick={() => setOpen(open === s.step_id ? null : s.step_id)}>
                    <td className="p-2 mono">{s.test_id}</td><td className="p-2 font-medium">{s.title}</td><td className="p-2">{s.agent}</td>
                    <td className="p-2">{s.expected}</td><td className="p-2">{s.actual || '—'}</td><td className="p-2">{s.api_status}</td>
                    <td className="p-2">{(s.duration_ms / 1000).toFixed(1)}s</td><td className="p-2"><Badge status={s.status} /></td>
                  </tr>
                  {open === s.step_id && (
                    <tr className="bg-slate-50"><td colSpan={8} className="px-4 py-2">
                      <div className="mono text-[11px] text-slate-500 mb-1">{s.operation}</div>
                      {s.error && <div className="text-red-700 mb-1">{s.error}</div>}
                      {s.checks.map((c, i) => <div key={i} className={c.passed ? 'text-green-700' : 'text-red-700'}>{c.passed ? '✔' : '✘'} {c.name} — expected <b>{c.expected}</b>, got <b>{c.actual}</b></div>)}
                    </td></tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </section>

        <div className="grid grid-cols-2 gap-4">
          <section className="card">
            <h2 className="px-3 py-2 font-semibold text-sm border-b border-slate-200">Agent performance</h2>
            <table className="w-full text-xs"><thead className="text-left text-slate-500"><tr><th className="p-2">Agent</th><th className="p-2">Steps</th><th className="p-2">Pass</th><th className="p-2">Fail</th><th className="p-2">Blocked</th><th className="p-2">Walking</th><th className="p-2">HMS time</th></tr></thead>
              <tbody>{r.agent_performance.map((a) => (
                <tr key={a.agent_id} className="border-t border-slate-100"><td className="p-2">{a.name}</td><td className="p-2">{a.steps}</td><td className="p-2">{a.passed}</td><td className="p-2">{a.failed}</td><td className="p-2">{a.blocked}</td>
                  <td className="p-2">{(a.walk_ms / 1000).toFixed(1)}s</td><td className="p-2">{a.api_ms.toFixed(0)} ms</td></tr>))}</tbody></table>
          </section>
          <section className="card">
            <h2 className="px-3 py-2 font-semibold text-sm border-b border-slate-200">Workflow bottlenecks</h2>
            <ul className="p-3 text-xs space-y-1">
              {r.bottlenecks.map((b) => <li key={b.step_id}><b>{b.step_id} {b.title}</b>: {(b.duration_ms / 1000).toFixed(1)}s — walking {(b.walk_ms / 1000).toFixed(1)}s, HMS {b.api_ms.toFixed(0)} ms (mostly {b.reason})</li>)}
            </ul>
            <div className="px-3 pb-3 text-xs"><b>Slowest HMS calls:</b>
              <ul>{r.slowest_api_calls.map((c, i) => <li key={i} className="mono">{c.endpoint} — {c.duration_ms.toFixed(0)} ms ({c.status ?? 'ERR'})</li>)}</ul></div>
          </section>
        </div>

        {r.api_errors.length > 0 && (
          <section className="card">
            <h2 className="px-3 py-2 font-semibold text-sm border-b border-slate-200 text-red-700">API errors</h2>
            <ul className="p-3 text-xs mono space-y-1">{r.api_errors.map((e, i) => <li key={i}>[{e.step_id}] {e.method} {e.endpoint} → {e.status ?? 'no response'}: {e.error}</li>)}</ul>
          </section>
        )}
        <section className="card p-3 text-xs"><b>Expected outcomes (from scenario):</b> {r.expected_outcomes || '—'}</section>
      </div>
    </div>
  );
}
