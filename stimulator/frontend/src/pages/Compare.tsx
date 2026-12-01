import { useEffect, useState } from 'react';
import { api } from '../api';
import type { Report } from '../types';
import { Badge, fmtTime, navigate } from '../components/ui';

export function Compare({ a, b }: { a: string; b: string }) {
  const [data, setData] = useState<{ a: Report; b: Report } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api.compare(a, b).then(setData).catch((e) => setErr(String(e))); }, [a, b]);
  if (!data) return <div className="p-8 text-slate-500">{err ?? 'Loading…'}</div>;

  const titles = [...new Set([...data.a.steps.map((s) => s.title), ...data.b.steps.map((s) => s.title)])];
  const metric = (label: string, x: React.ReactNode, y: React.ReactNode) => (
    <tr className="border-t border-slate-100"><td className="p-2 text-slate-500">{label}</td><td className="p-2">{x}</td><td className="p-2">{y}</td></tr>
  );
  return (
    <div className="h-full overflow-auto"><div className="p-4 max-w-5xl mx-auto space-y-4">
      <h1 className="text-xl font-semibold">Compare executions</h1>
      <section className="card overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr><th className="p-2 w-48"></th>
            {[data.a, data.b].map((r) => <th key={r.run_id} className="p-2"><button className="mono underline" onClick={() => navigate(`#/report/${r.run_id}`)}>{r.run_id}</button></th>)}</tr></thead>
          <tbody>
            {metric('Scenario', data.a.scenario_name, data.b.scenario_name)}
            {metric('Started', fmtTime(data.a.start_time), fmtTime(data.b.start_time))}
            {metric('HMS', data.a.hms_mode, data.b.hms_mode)}
            {metric('Overall', <Badge status={data.a.overall} />, <Badge status={data.b.overall} />)}
            {metric('Passed / Failed / Blocked', `${data.a.passed} / ${data.a.failed} / ${data.a.blocked}`, `${data.b.passed} / ${data.b.failed} / ${data.b.blocked}`)}
            {metric('API operations / errors', `${data.a.api_operations} / ${data.a.api_errors.length}`, `${data.b.api_operations} / ${data.b.api_errors.length}`)}
            {metric('Duration', `${data.a.total_duration_s ?? '—'}s`, `${data.b.total_duration_s ?? '—'}s`)}
          </tbody>
        </table>
      </section>
      <section className="card overflow-hidden">
        <h2 className="px-3 py-2 font-semibold text-sm border-b border-slate-200">Step by step</h2>
        <table className="w-full text-xs">
          <tbody>
            {titles.map((t) => {
              const x = data.a.steps.find((s) => s.title === t);
              const y = data.b.steps.find((s) => s.title === t);
              const changed = x?.status !== y?.status;
              return (
                <tr key={t} className={`border-t border-slate-100 ${changed ? 'bg-amber-50' : ''}`}>
                  <td className="p-2 w-48 font-medium">{t}</td>
                  {[x, y].map((s, i) => (
                    <td key={i} className="p-2">{s ? <><Badge status={s.status} /> <span className="text-slate-500">{(s.duration_ms / 1000).toFixed(1)}s</span>
                      {s.error && <div className="text-red-700 mt-0.5">{s.error}</div>}</> : <span className="text-slate-400">not in this run</span>}</td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div></div>
  );
}
