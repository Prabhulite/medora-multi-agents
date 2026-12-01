import { Fragment, useEffect, useState } from 'react';
import { api } from '../api';
import type { AppConfig, RunSummary, Scenario } from '../types';
import { Badge, fmtTime, navigate } from '../components/ui';

export function Library({ config }: { config: AppConfig }) {
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [msg, setMsg] = useState<string | null>(null);

  const load = () => Promise.all([api.scenarios(), api.runs()]).then(([s, r]) => { setScenarios(s); setRuns(r); }).catch((e) => setMsg(String(e)));
  useEffect(() => { load(); }, []);

  const run = async (s: Scenario) => {
    try {
      await api.startRun(s.id);
      navigate('#/');
    } catch (e) { setMsg(`Cannot start "${s.input.title}": ${(e as Error).message}`); }
  };
  const remove = async (s: Scenario) => {
    if (!confirm(`Delete scenario "${s.input.title}" and its ${s.run_count ?? 0} past execution(s)?`)) return;
    try { await api.deleteScenario(s.id); load(); } catch (e) { setMsg((e as Error).message); }
  };
  const togglePick = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id].slice(-2)));

  return (
    <div className="h-full overflow-auto"><div className="p-4 max-w-7xl mx-auto space-y-4">
      <div className="flex items-center gap-2">
        <h1 className="text-xl font-semibold">Scenario library</h1>
        <div className="ml-auto flex gap-2">
          {picked.length === 2 && <button className="btn" onClick={() => navigate(`#/compare/${picked[0]}/${picked[1]}`)}>Compare 2 executions</button>}
          {config.hms_mode === 'mock' && (
            <button className="btn" onClick={async () => { await api.resetMock(); setMsg('Mock HMS data cleared (patients, visits, orders, invoices).'); }}>
              Reset mock HMS data
            </button>
          )}
          <button className="btn btn-primary" onClick={() => navigate('#/scenario/new')}>+ New scenario</button>
        </div>
      </div>
      {msg && <div className="card px-3 py-2 text-sm text-slate-700 flex justify-between">{msg}<button onClick={() => setMsg(null)}>✕</button></div>}

      {scenarios.length === 0 ? (
        <div className="card p-8 text-center text-slate-500">
          No scenarios yet. <button className="text-blue-600 underline" onClick={() => navigate('#/scenario/new')}>Create your first test scenario</button>
          {' '}or <button className="text-blue-600 underline" onClick={async () => { await api.addExamples(); load(); }}>add the 3 example scenarios</button>.
        </div>
      ) : (
        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-500">
              <tr><th className="p-2">Scenario</th><th className="p-2">Test case</th><th className="p-2">Patient</th><th className="p-2">Steps</th>
                <th className="p-2">Last result</th><th className="p-2 text-right">Actions</th></tr>
            </thead>
            <tbody>
              {scenarios.map((s) => {
                const mine = runs.filter((r) => r.scenario_id === s.id);
                return (
                  <Fragment key={s.id}>
                    <tr className="border-t border-slate-100">
                      <td className="p-2"><div className="font-medium">{s.input.title}</div><div className="text-xs text-slate-500">updated {fmtTime(s.updated_at)}</div></td>
                      <td className="p-2 mono text-xs">{s.input.test_case_id || '—'}</td>
                      <td className="p-2 text-xs">{s.input.patient_name}, {s.input.age}y · {s.input.patient_type} · {s.input.arrival_type}</td>
                      <td className="p-2 text-xs">{s.workflow ? s.workflow.steps.length : <span className="text-amber-700">not interpreted</span>}</td>
                      <td className="p-2"><Badge status={s.last_run?.overall ?? s.last_run?.status} /></td>
                      <td className="p-2 text-right whitespace-nowrap space-x-1">
                        <button className="btn btn-primary" disabled={!s.workflow || !!config.target_problem} onClick={() => run(s)}>▶ Run</button>
                        <button className="btn" onClick={() => navigate(`#/scenario/${s.id}`)}>Edit</button>
                        <button className="btn" onClick={async () => { await api.duplicateScenario(s.id); load(); }}>Duplicate</button>
                        <button className="btn" onClick={() => setOpen(open === s.id ? null : s.id)}>History ({mine.length})</button>
                        <button className="btn btn-danger" onClick={() => remove(s)}>Delete</button>
                      </td>
                    </tr>
                    {open === s.id && (
                      <tr className="bg-slate-50">
                        <td colSpan={6} className="p-2">
                          {mine.length === 0 ? <div className="text-xs text-slate-500 p-2">No executions yet.</div> : (
                            <table className="w-full text-xs">
                              <thead className="text-slate-500 text-left"><tr><th className="p-1">Compare</th><th className="p-1">Run</th><th className="p-1">Started</th>
                                <th className="p-1">HMS</th><th className="p-1">Pass/Fail/Blocked/Skipped</th><th className="p-1">API calls</th><th className="p-1">Result</th><th></th></tr></thead>
                              <tbody>
                                {mine.map((r) => (
                                  <tr key={r.id} className="border-t border-slate-200">
                                    <td className="p-1"><input type="checkbox" checked={picked.includes(r.id)} onChange={() => togglePick(r.id)} /></td>
                                    <td className="p-1 mono">{r.id}</td>
                                    <td className="p-1">{fmtTime(r.started_at)}</td>
                                    <td className="p-1 uppercase">{r.hms_mode}</td>
                                    <td className="p-1">{r.counts.PASS ?? 0} / {r.counts.FAIL ?? 0} / {r.counts.BLOCKED ?? 0} / {r.counts.SKIPPED ?? 0}</td>
                                    <td className="p-1">{r.api_calls}</td>
                                    <td className="p-1"><Badge status={r.overall ?? r.status} /></td>
                                    <td className="p-1 text-right space-x-1">
                                      <button className="btn" onClick={() => navigate(`#/report/${r.id}`)}>Report</button>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div></div>
  );
}
