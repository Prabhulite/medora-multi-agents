import { useEffect, useMemo, useState } from 'react';
import { api, getErrorMessage } from '../../lib/api';
import './ReportBuilder.css';

type FieldType = 'text' | 'number' | 'money' | 'date';
interface Field { key: string; label: string; type: FieldType; group: boolean }
interface Dataset { key: string; label: string; dateLabel: string; defaultColumns: string[]; fields: Field[] }
type Agg = { fn: 'count' | 'sum' | 'avg' | 'min' | 'max'; field?: string };
type Filter = { field: string; op: 'eq' | 'neq' | 'contains' | 'gte' | 'lte'; value: string };
interface Definition { dataset: string; columns: string[]; groupBy: string[]; aggregates: Agg[]; filters: Filter[]; from: string | null; to: string | null; sort: { key: string; dir: 'asc' | 'desc' } | null; limit?: number }
interface Result { columns: Array<{ key: string; label: string; type: FieldType }>; rows: Array<Record<string, string | number | null>>; totals: { rows: number; sums: Record<string, number> } | null; truncated: boolean }
interface Saved { id: number; name: string; dataset: string; definition: Definition; isShared: boolean; owner: string | null; mine: boolean }

const today = () => new Date().toISOString().slice(0, 10);
const monthStart = () => `${today().slice(0, 8)}01`;
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const show = (v: string | number | null, type: FieldType) => (v === null || v === undefined || v === '' ? '—' : type === 'money' ? inr.format(Number(v)) : type === 'number' ? Number(v).toLocaleString('en-IN', { maximumFractionDigits: 1 }) : String(v));
const OPS: Array<[Filter['op'], string]> = [['eq', 'is'], ['neq', 'is not'], ['contains', 'contains'], ['gte', 'at least'], ['lte', 'at most']];
const FNS: Array<[Agg['fn'], string]> = [['count', 'Count'], ['sum', 'Total'], ['avg', 'Average'], ['min', 'Lowest'], ['max', 'Highest']];

/** Build your own report: pick what to report on, the columns (or group + totals), filters and dates; save or export. */
export function ReportBuilder() {
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [saved, setSaved] = useState<Saved[]>([]);
  const [def, setDef] = useState<Definition>({ dataset: '', columns: [], groupBy: [], aggregates: [], filters: [], from: monthStart(), to: today(), sort: null });
  const [mode, setMode] = useState<'list' | 'summary'>('list');
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const ds = datasets.find((d) => d.key === def.dataset);
  const numeric = useMemo(() => ds?.fields.filter((f) => f.type === 'number' || f.type === 'money') ?? [], [ds]);

  const loadSaved = () => api.get<{ data: Saved[] }>('/report-builder/saved').then((r) => setSaved(r.data.data)).catch(() => undefined);
  useEffect(() => {
    api.get<{ data: Dataset[] }>('/report-builder/datasets').then((r) => {
      setDatasets(r.data.data);
      const first = r.data.data[0];
      if (first) setDef((d) => ({ ...d, dataset: first.key, columns: first.defaultColumns }));
    }).catch((e) => setError(getErrorMessage(e, 'Unable to load report options')));
    void loadSaved();
  }, []);

  const pickDataset = (key: string) => {
    const next = datasets.find((d) => d.key === key);
    setDef((d) => ({ ...d, dataset: key, columns: next?.defaultColumns ?? [], groupBy: [], aggregates: [], filters: [], sort: null }));
    setResult(null);
  };
  const body = (): Definition => (mode === 'summary'
    ? { ...def, columns: [], aggregates: def.aggregates.length ? def.aggregates : [{ fn: 'count' }] }
    : { ...def, groupBy: [], aggregates: [] });

  const run = async () => {
    setBusy(true); setError(''); setNotice('');
    try { setResult((await api.post<{ data: Result }>('/report-builder/run', body())).data.data); }
    catch (e) { setError(getErrorMessage(e, 'Unable to run the report')); setResult(null); }
    finally { setBusy(false); }
  };
  const exportCsv = async () => {
    try {
      const r = await api.post('/report-builder/export', body(), { responseType: 'blob' });
      const url = URL.createObjectURL(r.data as Blob);
      const a = document.createElement('a'); a.href = url; a.download = `medora-${def.dataset}-report.csv`; a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) { setError(getErrorMessage(e, 'Unable to export')); }
  };
  const save = async () => {
    const name = window.prompt('Name for this report (e.g. "Daily collection by cashier")')?.trim();
    if (!name) return;
    const share = window.confirm('Share it with everyone who can run reports?\n\nOK = shared, Cancel = only you.');
    try { await api.post('/report-builder/saved', { name, isShared: share, definition: body() }); setNotice(`Saved "${name}".`); void loadSaved(); }
    catch (e) { setError(getErrorMessage(e, 'Unable to save')); }
  };
  const open = (s: Saved) => {
    setDef({ ...s.definition, from: s.definition.from ?? monthStart(), to: s.definition.to ?? today(), sort: s.definition.sort ?? null });
    setMode(s.definition.groupBy?.length ? 'summary' : 'list'); setResult(null); setNotice(`Opened "${s.name}". Press Run.`);
  };
  const remove = async (s: Saved) => {
    if (!window.confirm(`Delete the saved report "${s.name}"?`)) return;
    try { await api.delete(`/report-builder/saved/${s.id}`); void loadSaved(); } catch (e) { setError(getErrorMessage(e, 'Unable to delete')); }
  };
  const toggle = (list: string[], key: string) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]);

  if (!datasets.length && !error) return <p role="status">Loading report builder…</p>;
  return <div className="rb">
    {error ? <p className="reports-error" role="alert">{error}</p> : null}
    {notice ? <p className="rb__notice" role="status">{notice}</p> : null}
    {saved.length ? <section className="rb__card"><h3>Saved reports</h3><ul className="rb__saved">{saved.map((s) => <li key={s.id}><button type="button" className="rb__link" onClick={() => open(s)}>{s.name}</button><small>{datasets.find((d) => d.key === s.dataset)?.label ?? s.dataset}{s.isShared ? ' · shared' : ''}{!s.mine && s.owner ? ` · by ${s.owner}` : ''}</small>{s.mine ? <button type="button" className="rb__x" aria-label={`Delete ${s.name}`} onClick={() => void remove(s)}>×</button> : null}</li>)}</ul></section> : null}

    <section className="rb__card rb__setup">
      <div className="rb__row">
        <label>Report on<select value={def.dataset} onChange={(e) => pickDataset(e.target.value)}>{datasets.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}</select></label>
        <label>{ds?.dateLabel ?? 'Date'} from<input type="date" value={def.from ?? ''} onChange={(e) => setDef({ ...def, from: e.target.value || null })} /></label>
        <label>to<input type="date" value={def.to ?? ''} onChange={(e) => setDef({ ...def, to: e.target.value || null })} /></label>
        <div className="catalog-tabs" role="tablist" aria-label="Report type">
          <button type="button" role="tab" aria-selected={mode === 'list'} className={mode === 'list' ? 'is-active' : ''} onClick={() => { setMode('list'); setResult(null); }}>List</button>
          <button type="button" role="tab" aria-selected={mode === 'summary'} className={mode === 'summary' ? 'is-active' : ''} onClick={() => { setMode('summary'); setResult(null); }}>Summary (group & total)</button>
        </div>
      </div>

      {ds && mode === 'list' ? <fieldset className="rb__fields"><legend>Columns</legend>
        {ds.fields.map((f) => <label key={f.key}><input type="checkbox" checked={def.columns.includes(f.key)} onChange={() => setDef({ ...def, columns: toggle(def.columns, f.key) })} /> {f.label}</label>)}
      </fieldset> : null}

      {ds && mode === 'summary' ? <div className="rb__row">
        <label>Group by<select value={def.groupBy[0] ?? ''} onChange={(e) => setDef({ ...def, groupBy: [e.target.value, ...def.groupBy.slice(1)].filter(Boolean) })}><option value="">Choose…</option>{ds.fields.filter((f) => f.group).map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}</select></label>
        <label>then by<select value={def.groupBy[1] ?? ''} onChange={(e) => setDef({ ...def, groupBy: [def.groupBy[0], e.target.value].filter(Boolean) as string[] })} disabled={!def.groupBy[0]}><option value="">—</option>{ds.fields.filter((f) => f.group && f.key !== def.groupBy[0]).map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}</select></label>
        <div className="rb__aggs"><span>Show</span>
          {(def.aggregates.length ? def.aggregates : [{ fn: 'count' as const }]).map((a, i) => <span key={i} className="rb__agg">
            <select value={a.fn} onChange={(e) => { const list = [...(def.aggregates.length ? def.aggregates : [{ fn: 'count' as const }])]; list[i] = { fn: e.target.value as Agg['fn'], field: e.target.value === 'count' ? undefined : a.field ?? numeric[0]?.key }; setDef({ ...def, aggregates: list }); }}>{FNS.filter(([fn]) => fn === 'count' || numeric.length).map(([fn, l]) => <option key={fn} value={fn}>{l}</option>)}</select>
            {a.fn !== 'count' ? <select value={a.field ?? ''} onChange={(e) => { const list = [...def.aggregates]; list[i] = { ...a, field: e.target.value }; setDef({ ...def, aggregates: list }); }}>{numeric.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}</select> : null}
            {def.aggregates.length > 1 ? <button type="button" className="rb__x" onClick={() => setDef({ ...def, aggregates: def.aggregates.filter((_, k) => k !== i) })} aria-label="Remove">×</button> : null}
          </span>)}
          {numeric.length ? <button type="button" className="rb__link" onClick={() => setDef({ ...def, aggregates: [...(def.aggregates.length ? def.aggregates : [{ fn: 'count' as const }]), { fn: 'sum', field: numeric[0].key }] })}>+ add total</button> : null}
        </div>
      </div> : null}

      {ds ? <div className="rb__filters"><span>Only where</span>
        {def.filters.map((f, i) => <span key={i} className="rb__filter">
          <select value={f.field} onChange={(e) => { const list = [...def.filters]; list[i] = { ...f, field: e.target.value }; setDef({ ...def, filters: list }); }}>{ds.fields.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select>
          <select value={f.op} onChange={(e) => { const list = [...def.filters]; list[i] = { ...f, op: e.target.value as Filter['op'] }; setDef({ ...def, filters: list }); }}>{OPS.map(([op, l]) => <option key={op} value={op}>{l}</option>)}</select>
          <input value={f.value} maxLength={200} onChange={(e) => { const list = [...def.filters]; list[i] = { ...f, value: e.target.value }; setDef({ ...def, filters: list }); }} placeholder="value" />
          <button type="button" className="rb__x" onClick={() => setDef({ ...def, filters: def.filters.filter((_, k) => k !== i) })} aria-label="Remove filter">×</button>
        </span>)}
        {def.filters.length < 10 ? <button type="button" className="rb__link" onClick={() => setDef({ ...def, filters: [...def.filters, { field: ds.fields[0].key, op: 'eq', value: '' }] })}>+ add filter</button> : null}
      </div> : null}

      <div className="rb__actions">
        <button type="button" className="reports-btn is-primary" disabled={busy || (mode === 'summary' && !def.groupBy.length) || (mode === 'list' && !def.columns.length)} onClick={() => void run()}>{busy ? 'Running…' : 'Run report'}</button>
        <button type="button" className="reports-btn" onClick={() => void exportCsv()} disabled={busy}>Export CSV (Excel)</button>
        <button type="button" className="reports-btn" onClick={() => void save()}>Save report</button>
      </div>
    </section>

    {result ? <section className="rb__card">
      <p className="rb__meta">{result.totals ? `${result.totals.rows.toLocaleString('en-IN')} row${result.totals.rows === 1 ? '' : 's'}` : `${result.rows.length} group${result.rows.length === 1 ? '' : 's'}`}{result.truncated ? ` · showing the first ${result.rows.length}; export to get up to 5,000` : ''}</p>
      <div className="rb__table"><table>
        <thead><tr>{result.columns.map((c) => <th key={c.key} className={c.type === 'number' || c.type === 'money' ? 'num' : ''}><button type="button" className="rb__sort" onClick={() => { const dir = def.sort?.key === c.key && def.sort.dir === 'desc' ? 'asc' : 'desc'; setDef({ ...def, sort: { key: c.key, dir } }); }}>{c.label}{def.sort?.key === c.key ? (def.sort.dir === 'desc' ? ' ▼' : ' ▲') : ''}</button></th>)}</tr></thead>
        <tbody>
          {result.rows.length ? result.rows.map((r, i) => <tr key={i}>{result.columns.map((c) => <td key={c.key} className={c.type === 'number' || c.type === 'money' ? 'num' : ''}>{show(r[c.key], c.type)}</td>)}</tr>) : <tr><td colSpan={result.columns.length}>Nothing matches.</td></tr>}
          {result.totals && Object.keys(result.totals.sums).length ? <tr className="rb__total">{result.columns.map((c, i) => <td key={c.key} className={c.type === 'money' ? 'num' : ''}>{c.key in result.totals!.sums ? inr.format(result.totals!.sums[c.key]) : i === 0 ? 'Total (all rows)' : ''}</td>)}</tr> : null}
        </tbody>
      </table></div>
      {def.sort ? <p className="rb__meta">Sorting changed — press Run report to apply.</p> : null}
    </section> : null}
  </div>;
}
