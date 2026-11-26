import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { Modal } from '../../components/ui/Modal';
import { PageHeader } from '../../components/ui/PageHeader';
import { PatientSearchField } from '../../components/ui/PatientSearchField';
import { getErrorMessage } from '../../lib/api';
import { hasPermission } from '../../lib/permissions';
import { useAuth } from '../auth/AuthContext';
import {
  queueTokensApi, type DailyReport, type QueueToken, type ServicePoint, type ServicePointKind, type TokenAction, type TokenStatus,
} from './queue-tokens.api';
import './QueueTokens.css';

type Tab = 'issue' | 'counter' | 'tokens' | 'reports' | 'setup';
const KINDS: Array<{ value: ServicePointKind; label: string }> = [
  { value: 'pharmacy', label: 'Pharmacy' }, { value: 'cashier', label: 'Cashier' }, { value: 'lab_collection', label: 'Lab sample collection' },
  { value: 'radiology', label: 'Radiology' }, { value: 'opd_registration', label: 'OPD registration' }, { value: 'other', label: 'Other' },
];
const STATUS_TONE: Record<TokenStatus, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
  waiting: 'neutral', called: 'warning', serving: 'info', completed: 'success', skipped: 'danger', cancelled: 'danger',
};
const ACTION_DONE: Record<TokenAction, string> = { recall: 'recalled', start: 'now being served', skip: 'skipped', requeue: 'returned to the queue', complete: 'completed' };
const SP_KEY ='medora.queueTokens.servicePoint';
const COUNTER_KEY = 'medora.queueTokens.counter';
const readPref = (key: string) => { try { return Number(window.localStorage.getItem(key)) || 0; } catch { return 0; } };
const writePref = (key: string, value: number) => { try { window.localStorage.setItem(key, String(value)); } catch { /* storage unavailable */ } };
const time = (v: string | null) => (v ? new Date(v).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '—');
const dateTime = (v: string) => new Date(v).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const minutes = (v: number | null) => (v == null ? '—' : `${v.toLocaleString('en-IN', { maximumFractionDigits: 1 })} min`);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const waitedMin = (t: QueueToken) => Math.max(0, Math.round(((t.calledAt ? new Date(t.calledAt).getTime() : Date.now()) - new Date(t.issuedAt).getTime()) / 60000));

export function QueueConsolePage() {
  const { user } = useAuth();
  const can = { issue: hasPermission(user, 'queue.issue'), call: hasPermission(user, 'queue.call'), manage: hasPermission(user, 'queue.manage') };
  const [points, setPoints] = useState<ServicePoint[]>([]);
  const [pointId, setPointId] = useState<number>(readPref(SP_KEY));
  const [counterId, setCounterId] = useState<number>(readPref(COUNTER_KEY));
  const [tokens, setTokens] = useState<QueueToken[]>([]);
  const [tab, setTab] = useState<Tab>(can.call ? 'counter' : can.issue ? 'issue' : 'tokens');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [slip, setSlip] = useState<QueueToken | null>(null);
  const [confirm, setConfirm] = useState<{ token: QueueToken; action: 'skip' | 'callNextComplete' } | null>(null);
  const [cancelling, setCancelling] = useState<QueueToken | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [transferring, setTransferring] = useState<QueueToken | null>(null);
  const [transferTo, setTransferTo] = useState(0);
  const [statusFilter, setStatusFilter] = useState<'' | TokenStatus>('');
  const [search, setSearch] = useState('');

  const point = points.find((p) => p.id === pointId) ?? null;
  const counter = point?.counters.find((c) => c.id === counterId) ?? null;

  const loadPoints = useCallback(async () => {
    const list = await queueTokensApi.servicePoints(can.manage);
    setPoints(list);
    setPointId((current) => (list.some((p) => p.id === current && p.isActive) ? current : list.find((p) => p.isActive)?.id ?? 0));
  }, [can.manage]);
  const loadTokens = useCallback(async () => {
    if (!pointId) { setTokens([]); return; }
    setTokens(await queueTokensApi.tokens({ servicePointId: pointId }));
  }, [pointId]);
  const refresh = useCallback(async () => { try { await Promise.all([loadPoints(), loadTokens()]); } catch (e) { setError(getErrorMessage(e, 'Unable to load queue')); } }, [loadPoints, loadTokens]);

  useEffect(() => { void loadPoints().catch((e) => setError(getErrorMessage(e, 'Unable to load service points'))).finally(() => setLoading(false)); }, [loadPoints]);
  useEffect(() => { writePref(SP_KEY, pointId); void loadTokens().catch((e) => setError(getErrorMessage(e, 'Unable to load tokens'))); }, [pointId, loadTokens]);
  useEffect(() => { writePref(COUNTER_KEY, counterId); }, [counterId]);
  useEffect(() => { if (point && !point.counters.some((c) => c.id === counterId && c.isActive)) setCounterId(point.counters.find((c) => c.isActive)?.id ?? 0); }, [point, counterId]);
  useEffect(() => { const timer = window.setInterval(() => { void loadTokens().catch(() => undefined); }, 10000); return () => window.clearInterval(timer); }, [loadTokens]);

  const run = async (fn: () => Promise<unknown>, success?: string) => {
    setBusy(true); setError(''); setNotice('');
    try { await fn(); if (success) setNotice(success); await refresh(); } catch (e) { setError(getErrorMessage(e, 'Action failed')); } finally { setBusy(false); }
  };

  const current = useMemo(() => tokens.filter((t) => t.counterId === counterId && (t.status === 'called' || t.status === 'serving')), [tokens, counterId]);
  const waiting = useMemo(() => tokens.filter((t) => t.status === 'waiting').sort((a, b) => (a.priority === b.priority ? a.id - b.id : a.priority === 'priority' ? -1 : 1)), [tokens]);
  const skipped = useMemo(() => tokens.filter((t) => t.status === 'skipped'), [tokens]);
  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase();
    return tokens.filter((t) => (!statusFilter || t.status === statusFilter) && (!s || [t.tokenNumber, t.referenceId, t.patient?.name, t.patient?.mrdNumber].some((v) => v?.toLowerCase().includes(s))));
  }, [tokens, statusFilter, search]);

  const callNext = (completeCurrent: boolean) => run(async () => {
    const token = await queueTokensApi.callNext(counterId, completeCurrent);
    setNotice(token ? `Token ${token.tokenNumber} called to ${counter?.name ?? 'counter'}.` : 'No tokens waiting.');
  });
  const act = (token: QueueToken, action: TokenAction) => run(() => queueTokensApi.action(token.id, action), `Token ${token.tokenNumber} ${ACTION_DONE[action]}.`);

  const tabs: Array<[Tab, string, boolean]> = [['counter', 'Counter', can.call], ['issue', 'Issue token', can.issue], ['tokens', "Today's tokens", true], ['reports', 'Reports', true], ['setup', 'Setup', can.manage]];
  const openDisplay = () => { if (point) window.open(`/queue-tokens/display/${encodeURIComponent(point.code)}`, '_blank', 'noopener'); };

  return <div className="qtk">
    <PageHeader title="Queue tokens" subtitle="Issue tokens, operate counters and monitor service point queues." actions={point ? <Button variant="secondary" onClick={openDisplay}>Open display board</Button> : undefined} />
    {error && <Alert tone="error">{error}</Alert>}{notice && <Alert tone="success">{notice}</Alert>}
    {loading ? <p className="qtk-muted">Loading service points…</p> : <>
      <div className="qtk-bar">
        <label>Service point<select value={pointId} onChange={(e) => setPointId(Number(e.target.value))}>
          {points.length === 0 && <option value={0}>No service points</option>}
          {points.map((p) => <option key={p.id} value={p.id} disabled={!p.isActive}>{p.name} ({p.code}){p.isActive ? '' : ' — inactive'}</option>)}
        </select></label>
        {point && <div className="qtk-stats"><span>Waiting<strong>{point.today.waiting}</strong></span><span>In progress<strong>{point.today.inProgress}</strong></span><span>Completed<strong>{point.today.completed}</strong></span><span>Issued today<strong>{point.today.issued}</strong></span></div>}
      </div>
      <div className="qtk-tabs" role="tablist">{tabs.filter(([, , ok]) => ok).map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? 'is-active' : ''} onClick={() => setTab(key)}>{label}</button>)}</div>
      {!point && tab !== 'setup' && tab !== 'reports' ? <div className="qtk-card"><p className="qtk-muted">{can.manage ? 'Create a service point in Setup to start issuing tokens.' : 'No active service points are configured yet.'}</p></div> : <>
        {tab === 'issue' && point && <IssuePanel point={point} busy={busy} onIssued={(t) => { setSlip(t); void refresh(); }} setBusy={setBusy} setError={setError} />}
        {tab === 'counter' && point && <section className="qtk-grid">
          <div className="qtk-card">
            <div className="qtk-row"><label>Counter<select value={counterId} onChange={(e) => setCounterId(Number(e.target.value))}>
              {point.counters.filter((c) => c.isActive).length === 0 && <option value={0}>No counters</option>}
              {point.counters.filter((c) => c.isActive).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></label>
              <div className="qtk-actions">
                <Button disabled={busy || !counterId} onClick={() => (current.length ? setConfirm({ token: current[0], action: 'callNextComplete' }) : void callNext(false))}>{current.length ? 'Complete & call next' : 'Call next'}</Button>
              </div></div>
            <h2>Now at {counter?.name ?? 'counter'}</h2>
            {current.length === 0 ? <p className="qtk-muted">No token at this counter. Use “Call next”.</p> : current.map((t) => <div key={t.id} className="qtk-current">
              <div className="qtk-current__num">{t.tokenNumber}{t.priority === 'priority' && <Badge tone="warning">Priority</Badge>}</div>
              <div className="qtk-current__meta"><Badge tone={STATUS_TONE[t.status]}>{t.status}</Badge> {t.patient ? `${t.patient.name} · ${t.patient.mrdNumber}` : 'No patient linked'}{t.referenceId ? ` · ${t.referenceType ?? 'Ref'} ${t.referenceId}` : ''} · called {time(t.calledAt)} · waited {waitedMin(t)} min{t.callCount > 1 ? ` · called ${t.callCount}×` : ''}</div>
              <div className="qtk-actions">
                {t.status === 'called' && <Button size="sm" variant="secondary" disabled={busy} onClick={() => void act(t, 'recall')}>Recall</Button>}
                {t.status === 'called' && <Button size="sm" variant="secondary" disabled={busy} onClick={() => void act(t, 'start')}>Start serving</Button>}
                <Button size="sm" disabled={busy} onClick={() => void act(t, 'complete')}>Complete</Button>
                {t.status === 'called' && <Button size="sm" variant="danger" disabled={busy} onClick={() => setConfirm({ token: t, action: 'skip' })}>Skip (no show)</Button>}
                <Button size="sm" variant="ghost" disabled={busy || points.filter((p) => p.isActive && p.id !== point.id).length === 0} onClick={() => { setTransferring(t); setTransferTo(points.find((p) => p.isActive && p.id !== point.id)?.id ?? 0); }}>Transfer…</Button>
              </div></div>)}
          </div>
          <div className="qtk-card">
            <h2>Waiting ({waiting.length})</h2>
            {waiting.length === 0 ? <p className="qtk-muted">Queue is empty.</p> : <ol className="qtk-list">{waiting.map((t) => <li key={t.id}><strong>{t.tokenNumber}</strong>{t.priority === 'priority' && <Badge tone="warning">Priority</Badge>}<span>{t.patient?.name ?? '—'} · {waitedMin(t)} min</span><Button size="sm" variant="ghost" disabled={busy || !counterId} onClick={() => void run(() => queueTokensApi.callToken(t.id, counterId), `Token ${t.tokenNumber} called.`)}>Call</Button></li>)}</ol>}
            <h2>Skipped ({skipped.length})</h2>
            {skipped.length === 0 ? <p className="qtk-muted">No skipped tokens.</p> : <ul className="qtk-list">{skipped.map((t) => <li key={t.id}><strong>{t.tokenNumber}</strong><span>skipped {time(t.skippedAt)}</span><Button size="sm" variant="ghost" disabled={busy || !counterId} onClick={() => void run(() => queueTokensApi.callToken(t.id, counterId), `Token ${t.tokenNumber} called.`)}>Call</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => void act(t, 'requeue')}>Requeue</Button></li>)}</ul>}
          </div>
        </section>}
        {tab === 'tokens' && point && <section className="qtk-card">
          <div className="qtk-row"><label>Status<select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as '' | TokenStatus)}><option value="">All</option>{(['waiting', 'called', 'serving', 'completed', 'skipped', 'cancelled'] as TokenStatus[]).map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
            <label>Search<input value={search} placeholder="Token, patient, reference" onChange={(e) => setSearch(e.target.value)} /></label>
            <Button variant="secondary" size="sm" onClick={() => void refresh()}>Refresh</Button></div>
          {filtered.length === 0 ? <p className="qtk-muted">No tokens match.</p> : <div className="qtk-scroll"><table><thead><tr><th>Token</th><th>Status</th><th>Patient</th><th>Reference</th><th>Counter</th><th>Issued</th><th>Called</th><th>Done</th><th></th></tr></thead><tbody>
            {filtered.map((t) => <tr key={t.id}><td><strong>{t.tokenNumber}</strong>{t.priority === 'priority' && <> <Badge tone="warning">P</Badge></>}{t.transferredFromTokenId && <small className="qtk-muted"> (transfer)</small>}</td><td><Badge tone={STATUS_TONE[t.status]}>{t.status}</Badge></td><td>{t.patient ? `${t.patient.name} (${t.patient.mrdNumber})` : '—'}</td><td>{t.referenceId ? `${t.referenceType ?? ''} ${t.referenceId}` : '—'}</td><td>{t.counterName ?? '—'}</td><td>{time(t.issuedAt)}</td><td>{time(t.calledAt)}</td><td>{time(t.completedAt ?? t.cancelledAt)}</td>
              <td className="qtk-actions"><Button size="sm" variant="ghost" onClick={() => setSlip(t)}>Slip</Button>{can.issue && ['waiting', 'called', 'skipped'].includes(t.status) && <Button size="sm" variant="ghost" onClick={() => { setCancelling(t); setCancelReason(''); }}>Cancel</Button>}</td></tr>)}
          </tbody></table></div>}
        </section>}
        {tab === 'reports' && <ReportsPanel points={points} />}
      </>}
      {tab === 'setup' && can.manage && <SetupPanel points={points} busy={busy} run={run} />}
    </>}

    <ConfirmDialog open={!!confirm} title={confirm?.action === 'skip' ? 'Skip token' : 'Complete and call next'} tone={confirm?.action === 'skip' ? 'danger' : 'primary'} confirming={busy}
      message={confirm?.action === 'skip' ? `Mark ${confirm.token.tokenNumber} as a no-show? It can be requeued later.` : `Complete ${confirm?.token.tokenNumber} and call the next token?`}
      confirmLabel={confirm?.action === 'skip' ? 'Skip token' : 'Complete & call next'}
      onCancel={() => setConfirm(null)} onConfirm={() => { const c = confirm; setConfirm(null); if (!c) return; if (c.action === 'skip') void act(c.token, 'skip'); else void callNext(true); }} />

    <Modal open={!!cancelling} title={`Cancel token ${cancelling?.tokenNumber ?? ''}`} onClose={() => setCancelling(null)} size="sm"
      footer={<><Button variant="secondary" onClick={() => setCancelling(null)}>Keep token</Button><Button variant="danger" disabled={busy || cancelReason.trim().length < 3} onClick={() => { const t = cancelling!; setCancelling(null); void run(() => queueTokensApi.cancel(t.id, cancelReason.trim()), `Token ${t.tokenNumber} cancelled.`); }}>Cancel token</Button></>}>
      <label className="qtk-field">Reason<input autoFocus maxLength={255} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="e.g. Issued in error" /></label>
    </Modal>

    <Modal open={!!transferring} title={`Transfer ${transferring?.tokenNumber ?? ''}`} onClose={() => setTransferring(null)} size="sm"
      footer={<><Button variant="secondary" onClick={() => setTransferring(null)}>Close</Button><Button disabled={busy || !transferTo} onClick={() => { const t = transferring!; setTransferring(null); void run(async () => { const r = await queueTokensApi.transfer(t.id, transferTo); setSlip(r.token); }, `Token ${t.tokenNumber} completed here and transferred.`); }}>Transfer</Button></>}>
      <p className="qtk-muted">The current token is completed here and a linked token is issued at the selected service point.</p>
      <label className="qtk-field">Send to<select value={transferTo} onChange={(e) => setTransferTo(Number(e.target.value))}>{points.filter((p) => p.isActive && p.id !== pointId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    </Modal>

    {slip && <div className="qtk-slip-backdrop" role="dialog" aria-label="Token slip"><div className="qtk-slip">
      <p className="qtk-slip__point">{slip.servicePoint?.name ?? 'Service point'}</p>
      <p className="qtk-slip__label">Your token number</p>
      <p className="qtk-slip__num">{slip.tokenNumber}</p>
      {slip.priority === 'priority' && <p className="qtk-slip__prio">PRIORITY</p>}
      {slip.patient && <p>{slip.patient.name} · {slip.patient.mrdNumber}</p>}
      {slip.referenceId && <p>{slip.referenceType ?? 'Ref'}: {slip.referenceId}</p>}
      <p className="qtk-slip__time">{dateTime(slip.issuedAt)}</p>
      <p className="qtk-slip__hint">Please wait for your number to be called on the display.</p>
      <div className="qtk-slip__actions"><Button onClick={() => window.print()}>Print slip</Button><Button variant="secondary" onClick={() => setSlip(null)}>Close</Button></div>
    </div></div>}
  </div>;
}

function IssuePanel({ point, busy, onIssued, setBusy, setError }: { point: ServicePoint; busy: boolean; onIssued: (t: QueueToken) => void; setBusy: (b: boolean) => void; setError: (e: string) => void }) {
  const blank = { patientId: 0, patientLabel: '', referenceType: '', referenceId: '', priority: 'normal' as 'normal' | 'priority', notes: '' };
  const [form, setForm] = useState(blank);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const token = await queueTokensApi.issue({ servicePointId: point.id, patientId: form.patientId || null, referenceType: form.referenceId ? form.referenceType || 'other' : null, referenceId: form.referenceId || null, priority: form.priority, notes: form.notes || null });
      setForm(blank); onIssued(token);
    } catch (err) { setError(getErrorMessage(err, 'Unable to issue token')); } finally { setBusy(false); }
  };
  return <section className="qtk-card"><h2>Issue token — {point.name}</h2>
    <form className="qtk-form" onSubmit={(e) => void submit(e)}>
      <div className="qtk-wide"><PatientSearchField required={false} label="Patient (optional)" value={form.patientLabel} onQueryChange={(q) => setForm((f) => ({ ...f, patientLabel: q, patientId: 0 }))} onSelect={(p) => setForm((f) => ({ ...f, patientId: p.id, patientLabel: `${p.fullName} (${p.mrdNumber})` }))} /></div>
      <label>Reference type<select value={form.referenceType} onChange={(e) => setForm({ ...form, referenceType: e.target.value })}><option value="">None</option><option value="invoice">Invoice / bill</option><option value="prescription">Prescription</option><option value="lab_order">Lab order</option><option value="radiology_order">Radiology order</option><option value="other">Other</option></select></label>
      <label>Reference number<input maxLength={60} value={form.referenceId} onChange={(e) => setForm({ ...form, referenceId: e.target.value })} placeholder="Bill / prescription number" /></label>
      <label>Priority<select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value as 'normal' | 'priority' })}><option value="normal">Normal</option><option value="priority">Priority (senior, disabled, emergency)</option></select></label>
      <label>Notes<input maxLength={255} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
      <div className="qtk-wide"><Button type="submit" size="lg" disabled={busy}>{busy ? 'Issuing…' : 'Issue token'}</Button></div>
    </form></section>;
}

function ReportsPanel({ points }: { points: ServicePoint[] }) {
  const [filters, setFilters] = useState({ from: today(), to: today(), servicePointId: 0 });
  const [report, setReport] = useState<DailyReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const load = async (e?: FormEvent) => {
    e?.preventDefault(); setLoading(true); setError('');
    try { setReport(await queueTokensApi.dailyReport({ from: filters.from, to: filters.to, ...(filters.servicePointId ? { servicePointId: filters.servicePointId } : {}) })); }
    catch (err) { setError(getErrorMessage(err, 'Unable to load report')); } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <section className="qtk-card">
    <form className="qtk-row" onSubmit={(e) => void load(e)}>
      <label>From<input type="date" required value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} /></label>
      <label>To<input type="date" required min={filters.from} value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} /></label>
      <label>Service point<select value={filters.servicePointId} onChange={(e) => setFilters({ ...filters, servicePointId: Number(e.target.value) })}><option value={0}>All</option>{points.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <Button type="submit" size="sm" disabled={loading}>{loading ? 'Loading…' : 'Run report'}</Button>
    </form>
    {error && <Alert tone="error">{error}</Alert>}
    {!report ? <p className="qtk-muted">{loading ? 'Loading…' : 'Run the report to see results.'}</p> : <>
      <h2>Tokens per service point per day</h2>
      {report.byServicePoint.length === 0 ? <p className="qtk-muted">No tokens in this period.</p> : <div className="qtk-scroll"><table><thead><tr><th>Date</th><th>Service point</th><th>Issued</th><th>Completed</th><th>Skipped</th><th>Cancelled</th><th>Pending</th><th>Priority</th><th>Transferred in</th><th>Avg wait</th><th>Max wait</th><th>Avg service</th></tr></thead><tbody>
        {report.byServicePoint.map((r) => <tr key={`${r.servicePointId}-${r.day}`}><td>{r.day}</td><td>{r.name}</td><td>{r.issued}</td><td>{r.completed}</td><td>{r.skipped}</td><td>{r.cancelled}</td><td>{r.pending}</td><td>{r.priorityTokens}</td><td>{r.transferredIn}</td><td>{minutes(r.avgWaitMinutes)}</td><td>{minutes(r.maxWaitMinutes)}</td><td>{minutes(r.avgServiceMinutes)}</td></tr>)}
      </tbody></table></div>}
      <h2>Counter-wise</h2>
      {report.byCounter.length === 0 ? <p className="qtk-muted">No counter activity in this period.</p> : <div className="qtk-scroll"><table><thead><tr><th>Date</th><th>Service point</th><th>Counter</th><th>Called</th><th>Completed</th><th>Skipped</th><th>Avg service</th></tr></thead><tbody>
        {report.byCounter.map((r) => <tr key={`${r.counterId}-${r.day}`}><td>{r.day}</td><td>{r.servicePointName}</td><td>{r.counterName}</td><td>{r.called}</td><td>{r.completed}</td><td>{r.skipped}</td><td>{minutes(r.avgServiceMinutes)}</td></tr>)}
      </tbody></table></div>}
    </>}
  </section>;
}

function SetupPanel({ points, busy, run }: { points: ServicePoint[]; busy: boolean; run: (fn: () => Promise<unknown>, success?: string) => Promise<void> }) {
  const blank = { code: '', name: '', kind: 'pharmacy' as ServicePointKind, tokenPrefix: '', counters: 'Counter 1' };
  const [form, setForm] = useState(blank);
  const [counterNames, setCounterNames] = useState<Record<number, string>>({});
  const create = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await queueTokensApi.createServicePoint({ code: form.code, name: form.name, kind: form.kind, tokenPrefix: form.tokenPrefix, counters: form.counters.split(',').map((s) => s.trim()).filter(Boolean) });
      setForm(blank);
    }, 'Service point created.');
  };
  return <section className="qtk-grid">
    <div className="qtk-card"><h2>New service point</h2>
      <form className="qtk-form" onSubmit={create}>
        <label>Code<input required maxLength={30} pattern="[A-Za-z0-9_\-]{2,30}" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} placeholder="PHARM-MAIN" /></label>
        <label>Name<input required maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Main pharmacy" /></label>
        <label>Kind<select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as ServicePointKind })}>{KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</select></label>
        <label>Token prefix<input required maxLength={6} pattern="[A-Za-z0-9\-]{1,6}" value={form.tokenPrefix} onChange={(e) => setForm({ ...form, tokenPrefix: e.target.value.toUpperCase() })} placeholder="PH" /></label>
        <label className="qtk-wide">Counters (comma separated)<input maxLength={600} value={form.counters} onChange={(e) => setForm({ ...form, counters: e.target.value })} /></label>
        <div className="qtk-wide"><Button type="submit" disabled={busy}>Create service point</Button></div>
      </form></div>
    <div className="qtk-card"><h2>Service points</h2>
      {points.length === 0 ? <p className="qtk-muted">None configured yet.</p> : points.map((p) => <div key={p.id} className="qtk-setup-item">
        <div className="qtk-row"><strong>{p.name}</strong><span className="qtk-muted">{p.code} · prefix {p.tokenPrefix} · {KINDS.find((k) => k.value === p.kind)?.label}</span>
          <Button size="sm" variant={p.isActive ? 'danger' : 'secondary'} disabled={busy} onClick={() => void run(() => queueTokensApi.updateServicePoint(p.id, { isActive: !p.isActive }), p.isActive ? 'Service point deactivated.' : 'Service point activated.')}>{p.isActive ? 'Deactivate' : 'Activate'}</Button></div>
        <ul className="qtk-chips">{p.counters.map((c) => <li key={c.id} className={c.isActive ? '' : 'is-off'}>{c.name}<button type="button" disabled={busy} title={c.isActive ? 'Deactivate counter' : 'Activate counter'} onClick={() => void run(() => queueTokensApi.updateCounter(c.id, { isActive: !c.isActive }), 'Counter updated.')}>{c.isActive ? '×' : '↺'}</button></li>)}</ul>
        <form className="qtk-row" onSubmit={(e) => { e.preventDefault(); const name = (counterNames[p.id] ?? '').trim(); if (!name) return; void run(async () => { await queueTokensApi.addCounter(p.id, { name }); setCounterNames((m) => ({ ...m, [p.id]: '' })); }, 'Counter added.'); }}>
          <input aria-label={`New counter for ${p.name}`} maxLength={60} placeholder="New counter name" value={counterNames[p.id] ?? ''} onChange={(e) => setCounterNames((m) => ({ ...m, [p.id]: e.target.value }))} />
          <Button type="submit" size="sm" variant="secondary" disabled={busy}>Add counter</Button>
        </form>
      </div>)}
    </div>
  </section>;
}

export default QueueConsolePage;
