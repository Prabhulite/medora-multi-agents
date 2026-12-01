import { useCallback, useEffect, useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { PageHeader } from '../../components/ui/PageHeader';
import { PatientSearchField } from '../../components/ui/PatientSearchField';
import { useAuth } from '../auth/AuthContext';
import { getErrorMessage } from '../../lib/api';
import { hasPermission } from '../../lib/permissions';
import { ACTION_FORM, STATUS_LABEL, tpaApi, type Insurer, type TpaAction, type TpaCase, type TpaCaseDetail, type TpaDashboard, type TpaStatus } from './tpa.api';
import './TpaPage.css';

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const rupees = (n: number | null | undefined) => (n === null || n === undefined ? '—' : money.format(n));
const when = (s: string | null) => (s ? new Date(s).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const duration = (minutes: number) => (minutes < 60 ? `${minutes} min` : minutes < 1440 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${Math.floor(minutes / 1440)} d`);
const STATUS_FILTERS: Array<[string, string]> = [['', 'All open'], ['draft', 'Draft'], ['submitted', 'Pre-auth sent'], ['query', 'Queries'], ['approved', 'Approved'], ['enhancement_requested', 'Enhancement'], ['final_submitted', 'Final bill sent'], ['final_approved', 'Final approved'], ['settled', 'Settled'], ['denied', 'Denied'], ['cancelled', 'Cancelled']];

function StatusBadge({ c }: { c: Pick<TpaCase, 'status' | 'minutesOverdue'> }) {
  return <span className={`tpa-status tpa-status--${c.status}`}>{STATUS_LABEL[c.status]}{c.minutesOverdue > 0 ? <em> · overdue {duration(c.minutesOverdue)}</em> : null}</span>;
}

/** Insurance / TPA desk: cashless pre-authorisation to settlement, with the receivables dashboard. */
export default function TpaPage() {
  const { user } = useAuth();
  const canManage = hasPermission(user, 'tpa.manage');
  const [view, setView] = useState<'cases' | 'ageing' | 'new'>('cases');
  const [dash, setDash] = useState<TpaDashboard | null>(null);
  const [cases, setCases] = useState<TpaCase[] | null>(null);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload((n) => n + 1), []);

  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => {
      Promise.all([tpaApi.dashboard(), tpaApi.list({ status, search, open: !status })])
        .then(([d, list]) => { if (live) { setDash(d); setCases(list); setError(''); } })
        .catch((err) => { if (live) setError(getErrorMessage(err, 'Unable to load TPA cases')); });
    }, search ? 250 : 0);
    return () => { live = false; window.clearTimeout(t); };
  }, [status, search, reload]);

  return <div className="tpa-page">
    <PageHeader title="Insurance / TPA" subtitle="Cashless cases from pre-authorisation to settlement" />
    {error ? <Alert tone="error">{error}</Alert> : null}
    {dash ? <div className="tpa-tiles">
      <article className={dash.overdue ? 'is-alert' : ''}><span>Waiting on insurer</span><strong>{dash.counts.awaitingInsurer}</strong><small>{dash.overdue ? `${dash.overdue} past the IRDAI time limit` : 'All within time limit'}</small></article>
      <article className={dash.counts.queries ? 'is-warn' : ''}><span>Queries to answer</span><strong>{dash.counts.queries}</strong><small>Drafts: {dash.counts.draft}</small></article>
      <article><span>Approved, in treatment</span><strong>{dash.counts.approved}</strong></article>
      <article><span>Receivable from insurers</span><strong>{rupees(dash.receivable)}</strong><small>{dash.counts.finalApproved} final-approved, unpaid</small></article>
      <article><span>Received (30 days)</span><strong>{rupees(dash.settledLast30Days)}</strong><small>Deductions {rupees(dash.deductionsLast30Days)}</small></article>
      <article><span>Denial rate (90 days)</span><strong>{dash.denialRatePercent === null ? '—' : `${dash.denialRatePercent}%`}</strong><small>Avg approval {dash.averageApprovalMinutes === null ? '—' : duration(dash.averageApprovalMinutes)}</small></article>
    </div> : null}

    <div className="catalog-tabs" role="tablist" aria-label="TPA">
      <button type="button" role="tab" aria-selected={view === 'cases'} className={view === 'cases' ? 'is-active' : ''} onClick={() => setView('cases')}>Cases</button>
      <button type="button" role="tab" aria-selected={view === 'ageing'} className={view === 'ageing' ? 'is-active' : ''} onClick={() => setView('ageing')}>Receivables ageing</button>
      {canManage ? <button type="button" role="tab" aria-selected={view === 'new'} className={view === 'new' ? 'is-active' : ''} onClick={() => setView('new')}>+ New case</button> : null}
    </div>

    {view === 'cases' ? <section className="tpa-card">
      <div className="tpa-filters">
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">{STATUS_FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Case no., UHID, name, policy or claim no." aria-label="Search cases" />
      </div>
      <div className="tpa-table"><table>
        <thead><tr><th>Case</th><th>Patient</th><th>Insurer / TPA</th><th>Status</th><th className="num">Requested</th><th className="num">Approved</th><th className="num">Patient pays</th><th>Updated</th></tr></thead>
        <tbody>
          {cases === null ? <tr><td colSpan={8}>Loading…</td></tr> : null}
          {cases && !cases.length ? <tr><td colSpan={8}>No cases here.{canManage ? ' Use “+ New case” to start a pre-authorisation.' : ''}</td></tr> : null}
          {cases?.map((c) => <tr key={c.id} onClick={() => setOpenId(c.id)} className="tpa-row" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setOpenId(c.id); }}>
            <td data-label="Case"><strong>{c.caseNumber}</strong>{c.admissionNumber ? <small>{c.admissionNumber}</small> : null}</td>
            <td data-label="Patient">{c.patientName}<small>UHID {c.mrdNumber}</small></td>
            <td data-label="Insurer">{c.companyName}{c.tpaName ? <small>{c.tpaName}</small> : null}</td>
            <td data-label="Status"><StatusBadge c={c} /></td>
            <td data-label="Requested" className="num">{rupees(c.requestedAmount)}</td>
            <td data-label="Approved" className="num">{rupees(c.finalApprovedAmount ?? c.approvedAmount)}</td>
            <td data-label="Patient pays" className="num">{rupees(c.patientShare)}</td>
            <td data-label="Updated">{when(c.updatedAt)}</td>
          </tr>)}
        </tbody>
      </table></div>
    </section> : null}

    {view === 'ageing' && dash ? <section className="tpa-card">
      <h2>Final-approved, not yet paid — by insurer</h2>
      <div className="tpa-table"><table>
        <thead><tr><th>Insurer</th><th className="num">Cases</th><th className="num">0–30 days</th><th className="num">31–60</th><th className="num">61–90</th><th className="num">Over 90</th><th className="num">Total</th></tr></thead>
        <tbody>
          {dash.ageing.length ? dash.ageing.map((a) => <tr key={a.companyId}><td>{a.companyName}</td><td className="num">{a.cases}</td><td className="num">{rupees(a.d0_30)}</td><td className="num">{rupees(a.d31_60)}</td><td className="num">{rupees(a.d61_90)}</td><td className={`num ${a.d90Plus ? 'tpa-late' : ''}`}>{rupees(a.d90Plus)}</td><td className="num"><strong>{rupees(a.total)}</strong></td></tr>)
            : <tr><td colSpan={7}>Nothing outstanding.</td></tr>}
        </tbody>
      </table></div>
    </section> : null}

    {view === 'new' && canManage ? <NewCaseForm onCreated={(c) => { setView('cases'); refresh(); setOpenId(c.id); }} /> : null}
    {openId ? <CaseDrawer id={openId} canManage={canManage} onClose={() => setOpenId(null)} onChanged={refresh} /> : null}
  </div>;
}

function NewCaseForm({ onCreated }: { onCreated: (c: TpaCaseDetail) => void }) {
  const [insurers, setInsurers] = useState<Insurer[]>([]);
  const [patient, setPatient] = useState<{ id: number; name: string } | null>(null);
  const [admissions, setAdmissions] = useState<Array<{ id: number; admissionNumber: string; status: string }>>([]);
  const [form, setForm] = useState({ admissionId: '', companyId: '', tpaName: '', policyNumber: '', memberNumber: '', diagnosis: '', plannedTreatment: '', estimatedAmount: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { tpaApi.insurers().then((rows) => setInsurers(rows.filter((r) => r.isActive))).catch(() => setInsurers([])); }, []);
  useEffect(() => {
    if (!patient) { setAdmissions([]); return; }
    tpaApi.admissions(patient.id).then((rows) => setAdmissions(rows.filter((a) => a.status !== 'discharged'))).catch(() => setAdmissions([]));
  }, [patient]);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    if (!patient) { setError('Choose the patient'); return; }
    setBusy(true);
    try {
      onCreated(await tpaApi.create({
        patientId: patient.id, admissionId: form.admissionId ? Number(form.admissionId) : null, companyId: Number(form.companyId), tpaName: form.tpaName || null,
        policyNumber: form.policyNumber, memberNumber: form.memberNumber || null, diagnosis: form.diagnosis, plannedTreatment: form.plannedTreatment || null,
        estimatedAmount: form.estimatedAmount ? Number(form.estimatedAmount) : 0,
      }));
    } catch (err) { setError(getErrorMessage(err, 'Unable to create the case')); } finally { setBusy(false); }
  };
  return <form className="tpa-card tpa-form" onSubmit={(e) => void submit(e)}>
    <h2>New cashless case</h2>
    {error ? <Alert tone="error">{error}</Alert> : null}
    <PatientSearchField label="Patient *" required onSelect={(p) => setPatient({ id: p.id, name: (p as { fullName?: string }).fullName ?? `Patient ${p.id}` })} />
    {patient ? <p className="tpa-muted">Selected: <strong>{patient.name}</strong></p> : null}
    <div className="tpa-grid">
      <label>Admission<select value={form.admissionId} onChange={set('admissionId')}><option value="">— Not admitted yet (planned) —</option>{admissions.map((a) => <option key={a.id} value={a.id}>{a.admissionNumber}</option>)}</select></label>
      <label>Insurer *<select required value={form.companyId} onChange={set('companyId')}><option value="">Select insurer</option>{insurers.map((i) => <option key={i.id} value={i.id}>{i.name}{i.companyType !== 'insurer' ? ` (${i.companyType})` : ''}</option>)}</select></label>
      <Input label="TPA (if any)" maxLength={160} value={form.tpaName} onChange={set('tpaName')} placeholder="e.g. Medi Assist" />
      <Input label="Policy no. *" required maxLength={120} value={form.policyNumber} onChange={set('policyNumber')} />
      <Input label="Member / card no." maxLength={80} value={form.memberNumber} onChange={set('memberNumber')} />
      <Input label="Estimated cost (₹) *" required type="number" min={1} step="1" value={form.estimatedAmount} onChange={set('estimatedAmount')} />
      <Input label="Diagnosis *" required maxLength={500} value={form.diagnosis} onChange={set('diagnosis')} />
      <Input label="Planned treatment / surgery" maxLength={500} value={form.plannedTreatment} onChange={set('plannedTreatment')} />
    </div>
    {!insurers.length ? <p className="tpa-muted">No insurers yet: add them under Credit Companies (type “insurer”).</p> : null}
    <div><Button type="submit" loading={busy}>Create case</Button></div>
  </form>;
}

function CaseDrawer({ id, canManage, onClose, onChanged }: { id: number; canManage: boolean; onClose: () => void; onChanged: () => void }) {
  const [c, setC] = useState<TpaCaseDetail | null>(null);
  const [action, setAction] = useState<TpaAction | null>(null);
  const [fields, setFields] = useState({ amount: '', note: '', reference: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { tpaApi.get(id).then(setC).catch((err) => setError(getErrorMessage(err, 'Unable to load the case'))); }, [id]);
  const update = (next: TpaCaseDetail) => { setC(next); onChanged(); };
  const toggleDoc = async (type: TpaCaseDetail['documents'][number]['type'], received: boolean) => {
    if (!c) return;
    try { update(await tpaApi.setDocument(c.id, type, received)); } catch (err) { setError(getErrorMessage(err, 'Unable to update the checklist')); }
  };
  const run = async (e: React.FormEvent) => {
    e.preventDefault(); if (!c || !action) return;
    setBusy(true); setError('');
    try {
      update(await tpaApi.act(c.id, { action, amount: fields.amount ? Number(fields.amount) : null, note: fields.note || null, reference: fields.reference || null }));
      setAction(null); setFields({ amount: '', note: '', reference: '' });
    } catch (err) { setError(getErrorMessage(err, 'Unable to record this step')); } finally { setBusy(false); }
  };
  const closed = c ? ['settled', 'cancelled', 'denied'].includes(c.status as TpaStatus) : true;
  const form = action ? ACTION_FORM[action] : null;
  return <div className="tpa-modal-backdrop" role="presentation" onClick={onClose}>
    <section className="tpa-modal" role="dialog" aria-modal="true" aria-labelledby="tpa-case-title" onClick={(e) => e.stopPropagation()}>
      <div className="tpa-modal__header"><div><span className="tpa-eyebrow">TPA CASE</span><h2 id="tpa-case-title">{c ? `${c.caseNumber} · ${c.patientName}` : 'Loading…'}</h2>{c ? <p>UHID {c.mrdNumber}{c.admissionNumber ? ` · ${c.admissionNumber}` : ''} · {c.companyName}{c.tpaName ? ` via ${c.tpaName}` : ''} · Policy {c.policyNumber}</p> : null}</div><button type="button" onClick={onClose} aria-label="Close">×</button></div>
      {error ? <Alert tone="error">{error}</Alert> : null}
      {c ? <>
        <div className="tpa-summary">
          <div><span>Status</span><StatusBadge c={c} /></div>
          <div><span>Requested</span><strong>{rupees(c.requestedAmount)}</strong></div>
          <div><span>Approved</span><strong>{rupees(c.approvedAmount)}</strong></div>
          <div><span>Final bill</span><strong>{rupees(c.finalBillAmount)}</strong></div>
          <div><span>Final approved</span><strong>{rupees(c.finalApprovedAmount)}</strong></div>
          <div><span>Patient pays</span><strong>{rupees(c.patientShare)}</strong></div>
          {c.settledAmount !== null ? <div><span>Received</span><strong>{rupees(c.settledAmount)}</strong><small>{c.settlementReference}</small></div> : null}
        </div>
        <p className="tpa-muted"><strong>Diagnosis:</strong> {c.diagnosis}{c.plannedTreatment ? ` · ${c.plannedTreatment}` : ''}{c.payerReference ? ` · Claim no. ${c.payerReference}` : ''}</p>

        {canManage && c.allowedActions.length ? <div className="tpa-actions">
          {c.allowedActions.map((a) => <Button key={a} size="sm" variant={ACTION_FORM[a].danger ? 'danger' : a === action ? 'primary' : 'secondary'} onClick={() => { setAction(a === action ? null : a); setError(''); }}>{ACTION_FORM[a].label}</Button>)}
        </div> : null}
        {form ? <form className="tpa-action-form" onSubmit={(e) => void run(e)}>
          {form.amount ? <Input label={form.amount} required type="number" min={1} step="0.01" value={fields.amount} onChange={(e) => setFields({ ...fields, amount: e.target.value })} /> : null}
          {form.reference ? <Input label={form.reference} required={action === 'settle'} maxLength={120} value={fields.reference} onChange={(e) => setFields({ ...fields, reference: e.target.value })} /> : null}
          {form.note ? <label className="tpa-textarea"><span>{form.note}</span><textarea required={action !== 'request_enhancement'} maxLength={2000} rows={2} value={fields.note} onChange={(e) => setFields({ ...fields, note: e.target.value })} /></label> : null}
          {!form.amount && !form.note && !form.reference ? <p className="tpa-muted">The insurer's response clock starts now.</p> : null}
          <div><Button type="submit" variant={form.danger ? 'danger' : 'primary'} loading={busy}>{form.label}</Button></div>
        </form> : null}

        <div className="tpa-columns">
          <section>
            <h3>Documents</h3>
            <ul className="tpa-docs">{c.documents.map((d) => <li key={d.type}><label><input type="checkbox" checked={d.received} disabled={!canManage || closed} onChange={(e) => void toggleDoc(d.type, e.target.checked)} /> {d.label}</label>{d.receivedAt ? <small>{when(d.receivedAt)}</small> : null}</li>)}</ul>
          </section>
          <section>
            <h3>Timeline</h3>
            <ol className="tpa-timeline">{c.events.map((e) => <li key={e.id}><strong>{e.type.replace(/_/g, ' ')}</strong>{e.amount !== null ? ` · ${rupees(e.amount)}` : ''}<small>{when(e.createdAt)}{e.userName ? ` · ${e.userName}` : ''}</small>{e.note ? <p>{e.note}</p> : null}</li>)}</ol>
          </section>
        </div>
      </> : null}
    </section>
  </div>;
}
