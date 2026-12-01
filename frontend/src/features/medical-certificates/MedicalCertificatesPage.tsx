import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { PatientSearchField } from '../../components/ui/PatientSearchField';
import { getErrorMessage } from '../../lib/api';
import { hasPermission } from '../../lib/permissions';
import type { Patient } from '../../types';
import { useAuth } from '../auth/AuthContext';
import {
  CERTIFICATE_TYPES, CERTIFICATE_TYPE_LABELS, medicalCertificatesApi,
  type Certificate, type CertificateDoctor, type CertificateTemplate, type CertificateType, type IssuePayload, type Letterhead, type Placeholder, type Preview,
} from './medical-certificates.api';
import './MedicalCertificatesPage.css';

type Tab = 'issue' | 'issued' | 'templates';
type Paper = 'A4' | 'A5';

const fmtDate = (iso: string | null | undefined) => (iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
const fmtDateTime = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '');
function inclusiveDays(from: string, to: string) {
  if (!from || !to) return null;
  const diff = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
  return diff >= 0 ? diff + 1 : null;
}
const isImageSrc = (value: string | null | undefined) => Boolean(value && /^(data:image\/|https?:\/\/)/.test(value));

/** Printable certificate. `renderedHtml` is produced server-side with every value HTML-escaped. */
function CertificatePrint({ cert, letterhead, paper, preview = false }: { cert: Pick<Certificate, 'title' | 'renderedHtml' | 'issueDate'> & Partial<Certificate>; letterhead: Letterhead | null; paper: Paper; preview?: boolean }) {
  const addressLine = letterhead ? [letterhead.address, letterhead.city, letterhead.state, letterhead.pincode].filter(Boolean).join(', ') : '';
  const contactLine = letterhead ? [letterhead.contactNumber && `Ph: ${letterhead.contactNumber}`, letterhead.email, letterhead.website].filter(Boolean).join(' · ') : '';
  return <article className={`mcert-sheet mcert-sheet--${paper.toLowerCase()}${preview ? ' mcert-sheet--preview' : ''}`}>
    <header className="mcert-sheet__head">
      {isImageSrc(letterhead?.logoData) && <img src={letterhead!.logoData!} alt="" className="mcert-sheet__logo" />}
      <div>
        <h2>{letterhead?.hospitalName || 'Hospital'}</h2>
        {addressLine && <p>{addressLine}</p>}
        {contactLine && <p>{contactLine}</p>}
        {letterhead?.registrationNumber && <p>Reg. No. {letterhead.registrationNumber}</p>}
      </div>
    </header>
    <h3 className="mcert-sheet__title">{cert.title}</h3>
    <div className="mcert-sheet__meta">
      <span>No: <strong>{cert.certificateNumber || '(assigned on issue)'}</strong></span>
      <span>Date: <strong>{fmtDate(cert.issueDate)}</strong></span>
    </div>
    {cert.status === 'revoked' && <p className="mcert-sheet__void">REVOKED — NOT VALID</p>}
    <div className="mcert-sheet__body" dangerouslySetInnerHTML={{ __html: cert.renderedHtml ?? '' }} />
    <footer className="mcert-sheet__sign">
      <div className="mcert-sheet__seal">Hospital seal</div>
      <div className="mcert-sheet__signature">
        <span className="mcert-sheet__line" />
        <strong>{cert.doctor?.name || 'Doctor'}</strong>
        {cert.doctor?.qualification && <span>{cert.doctor.qualification}</span>}
        {cert.doctor?.registrationNumber && <span>Reg. No. {cert.doctor.registrationNumber}</span>}
      </div>
    </footer>
    {!preview && (cert.printCount ?? 0) > 1 && <p className="mcert-sheet__copy">Duplicate copy {cert.printCount}</p>}
  </article>;
}

const blankIssue = { templateId: '', doctorId: '', fromDate: '', toDate: '', diagnosis: '', remarks: '', encounterId: '', admissionId: '' };
const blankTemplate = { code: '', name: '', certificateType: 'sick_leave' as CertificateType, description: '', body: '', isActive: true };

export function MedicalCertificatesPage() {
  const { user } = useAuth();
  const canIssue = hasPermission(user, 'certificates.issue');
  const canManageTemplates = hasPermission(user, 'certificates.manage_templates');
  const [tab, setTab] = useState<Tab>(canIssue ? 'issue' : 'issued');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [paper, setPaper] = useState<Paper>('A4');
  const [letterhead, setLetterhead] = useState<Letterhead | null>(null);
  const [templates, setTemplates] = useState<CertificateTemplate[]>([]);
  const [doctors, setDoctors] = useState<CertificateDoctor[]>([]);
  const [placeholders, setPlaceholders] = useState<Placeholder[]>([]);
  const [loadingRefs, setLoadingRefs] = useState(true);
  const [printing, setPrinting] = useState<Certificate | null>(null);

  // Issue tab
  const [patient, setPatient] = useState<Patient | null>(null);
  const [issueForm, setIssueForm] = useState(blankIssue);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [issued, setIssued] = useState<Certificate | null>(null);

  // Issued list tab
  const [filters, setFilters] = useState({ search: '', status: '', certificateType: '', from: '', to: '' });
  const [filterPatient, setFilterPatient] = useState<Patient | null>(null);
  const [certificates, setCertificates] = useState<Certificate[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState('');
  const [viewing, setViewing] = useState<Certificate | null>(null);
  const [revoking, setRevoking] = useState<Certificate | null>(null);
  const [revokeReason, setRevokeReason] = useState('');

  // Templates tab
  const [templateForm, setTemplateForm] = useState(blankTemplate);
  const [editingTemplate, setEditingTemplate] = useState<CertificateTemplate | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  const loadTemplates = useCallback(async () => setTemplates(await medicalCertificatesApi.templates()), []);
  useEffect(() => {
    let active = true;
    Promise.all([medicalCertificatesApi.templates(), medicalCertificatesApi.doctors(), medicalCertificatesApi.placeholders()])
      .then(([t, d, p]) => {
        if (!active) return;
        setTemplates(t); setDoctors(d); setPlaceholders(p);
        const own = d.find((doc) => doc.accountUserId === user?.id);
        if (own) setIssueForm((f) => ({ ...f, doctorId: String(own.id) }));
      })
      .catch((e) => active && setError(getErrorMessage(e, 'Unable to load certificate settings')))
      .finally(() => active && setLoadingRefs(false));
    // Letterhead endpoint is open to every certificate user; the full hospital profile needs admin rights.
    medicalCertificatesApi.letterhead()
      .then((head) => active && setLetterhead(head ?? null))
      .catch(() => undefined);
    return () => { active = false; };
  }, [user?.id]);

  const loadCertificates = useCallback(async () => {
    setListLoading(true); setListError('');
    try { setCertificates(await medicalCertificatesApi.list({ ...filters, patientId: filterPatient?.id })); }
    catch (e) { setListError(getErrorMessage(e, 'Unable to load certificates')); }
    finally { setListLoading(false); }
  }, [filters, filterPatient]);
  useEffect(() => { if (tab === 'issued') void loadCertificates(); }, [tab, filterPatient]); // eslint-disable-line react-hooks/exhaustive-deps

  // Print once the printable section for `printing` is in the DOM.
  useEffect(() => {
    if (!printing) return;
    const clearPrint = () => setPrinting(null);
    window.addEventListener('afterprint', clearPrint);
    const frame = window.requestAnimationFrame(() => {
      if (printing.status === 'issued') window.print();
      else clearPrint();
    });
    return () => { window.cancelAnimationFrame(frame); window.removeEventListener('afterprint', clearPrint); };
  }, [printing]);

  const activeTemplates = useMemo(() => templates.filter((t) => t.isActive), [templates]);
  const selectedTemplate = templates.find((t) => String(t.id) === issueForm.templateId) ?? null;
  const days = inclusiveDays(issueForm.fromDate, issueForm.toDate);
  const dateError = issueForm.fromDate && issueForm.toDate && issueForm.toDate < issueForm.fromDate ? 'To date cannot be before from date.' : '';

  const issuePayload = useCallback((): IssuePayload => ({
    templateId: Number(issueForm.templateId), patientId: patient?.id ?? null, doctorId: issueForm.doctorId ? Number(issueForm.doctorId) : null,
    encounterId: issueForm.encounterId ? Number(issueForm.encounterId) : null, admissionId: issueForm.admissionId ? Number(issueForm.admissionId) : null,
    fromDate: issueForm.fromDate || null, toDate: issueForm.toDate || null, diagnosis: issueForm.diagnosis.trim() || null, remarks: issueForm.remarks.trim() || null,
  }), [issueForm, patient]);

  // Live preview (server-side rendering, debounced).
  useEffect(() => {
    if (!canIssue || !issueForm.templateId || dateError) { setPreview(null); return; }
    let active = true;
    const timer = window.setTimeout(() => {
      medicalCertificatesApi.preview(issuePayload())
        .then((p) => { if (active) { setPreview(p); setPreviewError(''); } })
        .catch((e) => { if (active) { setPreview(null); setPreviewError(getErrorMessage(e, 'Preview unavailable')); } });
    }, 350);
    return () => { active = false; window.clearTimeout(timer); };
  }, [canIssue, issueForm, dateError, issuePayload]);

  const printCertificate = async (cert: Certificate) => {
    setError(''); setNotice('');
    try {
      const updated = await medicalCertificatesApi.print(cert.id);
      setPrinting(updated);
      setCertificates((rows) => rows.map((r) => (r.id === updated.id ? { ...r, printCount: updated.printCount, lastPrintedAt: updated.lastPrintedAt } : r)));
      if (issued?.id === updated.id) setIssued(updated);
      if (viewing?.id === updated.id) setViewing(updated);
    } catch (e) { setError(getErrorMessage(e, 'Unable to print certificate')); }
  };

  const submitIssue = async (e: FormEvent) => {
    e.preventDefault();
    if (!patient) { setError('Select a patient first.'); return; }
    if (dateError) { setError(dateError); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const cert = await medicalCertificatesApi.issue(issuePayload());
      setIssued(cert);
      setNotice(`Certificate ${cert.certificateNumber} issued.`);
    } catch (err) { setError(getErrorMessage(err, 'Unable to issue certificate')); }
    finally { setBusy(false); }
  };
  const resetIssue = () => { setIssued(null); setPatient(null); setIssueForm((f) => ({ ...blankIssue, doctorId: f.doctorId })); setPreview(null); setNotice(''); };

  const submitRevoke = async () => {
    if (!revoking) return;
    setBusy(true); setError('');
    try {
      const updated = await medicalCertificatesApi.revoke(revoking.id, revokeReason.trim());
      setPrinting((current) => current?.id === updated.id ? null : current);
      if (issued?.id === updated.id) setIssued(updated);
      setCertificates((rows) => rows.map((r) => (r.id === updated.id ? { ...updated, renderedHtml: undefined } : r)));
      if (viewing?.id === updated.id) setViewing(updated);
      setNotice(`Certificate ${updated.certificateNumber} revoked.`);
      setRevoking(null); setRevokeReason('');
    } catch (e) { setError(getErrorMessage(e, 'Unable to revoke certificate')); }
    finally { setBusy(false); }
  };

  const openCertificate = async (cert: Certificate) => {
    setError('');
    try { setViewing(await medicalCertificatesApi.get(cert.id)); } catch (e) { setError(getErrorMessage(e, 'Unable to load certificate')); }
  };

  const editTemplate = (t: CertificateTemplate) => { setEditingTemplate(t); setTemplateForm({ code: t.code, name: t.name, certificateType: t.certificateType, description: t.description ?? '', body: t.body, isActive: t.isActive }); };
  const insertPlaceholder = (token: string) => {
    const el = bodyRef.current;
    const start = el?.selectionStart ?? templateForm.body.length;
    const end = el?.selectionEnd ?? templateForm.body.length;
    const body = templateForm.body.slice(0, start) + token + templateForm.body.slice(end);
    setTemplateForm({ ...templateForm, body });
    window.requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(start + token.length, start + token.length); });
  };
  const submitTemplate = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(''); setNotice('');
    const payload = { name: templateForm.name, certificateType: templateForm.certificateType, description: templateForm.description.trim() || null, body: templateForm.body, isActive: templateForm.isActive };
    try {
      if (editingTemplate) { await medicalCertificatesApi.updateTemplate(editingTemplate.id, payload); setNotice('Template updated.'); }
      else { await medicalCertificatesApi.createTemplate({ ...payload, code: templateForm.code.trim() }); setNotice('Template created.'); }
      await loadTemplates(); setEditingTemplate(null); setTemplateForm(blankTemplate);
    } catch (err) { setError(getErrorMessage(err, 'Unable to save template')); }
    finally { setBusy(false); }
  };
  const toggleTemplate = async (t: CertificateTemplate) => {
    if (t.isActive && !window.confirm(`Deactivate template "${t.name}"? It will no longer be offered when issuing certificates.`)) return;
    setError('');
    try { await medicalCertificatesApi.updateTemplate(t.id, { isActive: !t.isActive }); await loadTemplates(); }
    catch (e) { setError(getErrorMessage(e, 'Unable to update template')); }
  };

  const paperSelect = <label className="mcert-paper">Paper<select value={paper} onChange={(e) => setPaper(e.target.value as Paper)}><option value="A4">A4</option><option value="A5">A5</option></select></label>;

  return <div className="mcert">
    {error && <Alert tone="error">{error}</Alert>}
    {notice && <Alert tone="success">{notice}</Alert>}
    <h1 className="mcert-sr-only">Medical certificates</h1>
    <div className="mcert-toolbar">
      <div className="mcert-views" role="group" aria-label="Certificate views">
        {canIssue && <button type="button" aria-pressed={tab === 'issue'} className={tab === 'issue' ? 'is-active' : ''} onClick={() => setTab('issue')}>Issue certificate</button>}
        <button type="button" aria-pressed={tab === 'issued'} className={tab === 'issued' ? 'is-active' : ''} onClick={() => setTab('issued')}>Issued certificates</button>
        <button type="button" aria-pressed={tab === 'templates'} className={tab === 'templates' ? 'is-active' : ''} onClick={() => setTab('templates')}>Templates</button>
      </div>
      {paperSelect}
    </div>

    {tab === 'issue' && canIssue && <div className="mcert-split">
      <section className="mcert-card">
        {issued ? <>
          <h2>Certificate issued</h2>
          <p><strong>{issued.certificateNumber}</strong> · {issued.title} · {issued.patient?.name} ({issued.patient?.mrdNumber})</p>
          <div className="mcert-actions"><Button onClick={() => void printCertificate(issued)}>Print</Button><Button variant="secondary" onClick={resetIssue}>Issue another</Button></div>
        </> : loadingRefs ? <p>Loading templates…</p> : activeTemplates.length === 0 ? <p>No active templates. {canManageTemplates ? 'Create one in the Templates tab.' : 'Ask a records officer to configure templates.'}</p> :
        <form className="mcert-form" onSubmit={(e) => void submitIssue(e)}>
          <div className="mcert-wide">
            <PatientSearchField label="Patient" value={patient?.mrdNumber ?? ''} onSelect={setPatient} onQueryChange={(q) => { if (patient && q !== patient.mrdNumber) setPatient(null); }} />
            {patient && <p className="mcert-hint">{patient.fullName} · {patient.mrdNumber} · {patient.gender}{patient.ageYears != null ? ` · ${patient.ageYears} yrs` : ''}</p>}
          </div>
          <label>Template<select required value={issueForm.templateId} onChange={(e) => setIssueForm({ ...issueForm, templateId: e.target.value })}><option value="">Select template</option>{activeTemplates.map((t) => <option key={t.id} value={t.id}>{t.name} ({CERTIFICATE_TYPE_LABELS[t.certificateType]})</option>)}</select></label>
          <label>Issuing doctor<select required value={issueForm.doctorId} onChange={(e) => setIssueForm({ ...issueForm, doctorId: e.target.value })}><option value="">Select doctor</option>{doctors.map((d) => <option key={d.id} value={d.id}>{d.name} — {d.qualification}</option>)}</select></label>
          <label>From date<input type="date" value={issueForm.fromDate} required={selectedTemplate?.certificateType === 'sick_leave'} onChange={(e) => setIssueForm({ ...issueForm, fromDate: e.target.value })} /></label>
          <label>To date<input type="date" value={issueForm.toDate} min={issueForm.fromDate || undefined} required={selectedTemplate?.certificateType === 'sick_leave'} onChange={(e) => setIssueForm({ ...issueForm, toDate: e.target.value })} /></label>
          <p className="mcert-wide mcert-hint">{dateError ? <span className="mcert-error">{dateError}</span> : days != null ? `${days} day${days === 1 ? '' : 's'} (inclusive)` : 'Dates are required when the template uses {{fromDate}}, {{toDate}} or {{days}}.'}</p>
          <label className="mcert-wide">Diagnosis<input maxLength={255} value={issueForm.diagnosis} onChange={(e) => setIssueForm({ ...issueForm, diagnosis: e.target.value })} placeholder="Defaults to the linked encounter diagnosis" /></label>
          <label className="mcert-wide">Remarks<textarea rows={4} maxLength={2000} value={issueForm.remarks} onChange={(e) => setIssueForm({ ...issueForm, remarks: e.target.value })} /></label>
          <label>Encounter ID (optional)<input type="number" min={1} value={issueForm.encounterId} onChange={(e) => setIssueForm({ ...issueForm, encounterId: e.target.value })} /></label>
          <label>Admission ID (optional)<input type="number" min={1} value={issueForm.admissionId} onChange={(e) => setIssueForm({ ...issueForm, admissionId: e.target.value })} /></label>
          <div className="mcert-wide"><Button type="submit" disabled={busy || !patient || Boolean(dateError)}>{busy ? 'Issuing…' : 'Issue certificate'}</Button></div>
        </form>}
      </section>
      <section className="mcert-card mcert-preview-pane">
        <h2>{issued ? 'Issued certificate' : 'Live preview'}</h2>
        {issued ? <CertificatePrint cert={issued} letterhead={letterhead} paper={paper} preview />
          : previewError ? <Alert tone="warning">{previewError}</Alert>
          : preview ? <CertificatePrint cert={{ ...preview, doctor: doctors.find((d) => String(d.id) === issueForm.doctorId) ?? null }} letterhead={letterhead} paper={paper} preview />
          : <p className="mcert-empty">Select a template to see the certificate preview.</p>}
      </section>
    </div>}

    {tab === 'issued' && <section className="mcert-card">
      <form className="mcert-filters" onSubmit={(e) => { e.preventDefault(); void loadCertificates(); }}>
        <label>Search<input value={filters.search} maxLength={100} placeholder="Number, patient, UHID, doctor" onChange={(e) => setFilters({ ...filters, search: e.target.value })} /></label>
        <div className="mcert-filter-patient"><PatientSearchField required={false} label="Patient" value={filterPatient?.mrdNumber ?? ''} onSelect={setFilterPatient} onQueryChange={(q) => { if (!q.trim()) setFilterPatient(null); }} /></div>
        <label>Status<select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}><option value="">All</option><option value="issued">Issued</option><option value="revoked">Revoked</option></select></label>
        <label>Type<select value={filters.certificateType} onChange={(e) => setFilters({ ...filters, certificateType: e.target.value })}><option value="">All</option>{CERTIFICATE_TYPES.map((t) => <option key={t} value={t}>{CERTIFICATE_TYPE_LABELS[t]}</option>)}</select></label>
        <label>From<input type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} /></label>
        <label>To<input type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => setFilters({ ...filters, to: e.target.value })} /></label>
        <div className="mcert-filter-actions"><Button type="submit" size="sm">Apply</Button>{filterPatient && <Button type="button" size="sm" variant="ghost" onClick={() => setFilterPatient(null)}>Clear patient</Button>}</div>
      </form>
      {listError && <Alert tone="error">{listError}</Alert>}
      {listLoading ? <p>Loading certificates…</p> : certificates.length === 0 ? <p className="mcert-empty">No certificates match these filters.</p> :
        <div className="mcert-scroll"><table className="mcert-table"><thead><tr><th>Number</th><th>Date</th><th>Patient</th><th>Certificate</th><th>Doctor</th><th>Period</th><th>Status</th><th>Prints</th><th></th></tr></thead>
          <tbody>{certificates.map((c) => <tr key={c.id}>
            <td>{c.certificateNumber}</td><td>{fmtDate(c.issueDate)}</td>
            <td>{c.patient?.name}<small>{c.patient?.mrdNumber}</small></td>
            <td>{c.title}<small>{CERTIFICATE_TYPE_LABELS[c.certificateType]}</small></td>
            <td>{c.doctor?.name}</td>
            <td>{c.fromDate ? `${fmtDate(c.fromDate)}${c.toDate ? ` – ${fmtDate(c.toDate)}` : ''}` : '—'}{c.days != null && <small>{c.days} day{c.days === 1 ? '' : 's'}</small>}</td>
            <td><Badge tone={c.status === 'issued' ? 'success' : 'danger'}>{c.status}</Badge></td>
            <td>{c.printCount}</td>
            <td className="mcert-row-actions">
              <Button size="sm" variant="ghost" onClick={() => void openCertificate(c)}>View</Button>
              {c.status === 'issued' && <Button size="sm" variant="secondary" onClick={() => void printCertificate(c)}>{c.printCount > 0 ? 'Reprint' : 'Print'}</Button>}
              {c.status === 'issued' && canIssue && <Button size="sm" variant="danger" onClick={() => { setRevoking(c); setRevokeReason(''); }}>Revoke</Button>}
            </td>
          </tr>)}</tbody></table></div>}
    </section>}

    {tab === 'templates' && <div className="mcert-split">
      <section className="mcert-card">
        <div className="mcert-templates-head"><h2>Templates</h2>{canManageTemplates ? <Button size="sm" onClick={() => { setEditingTemplate(null); setTemplateForm(blankTemplate); }}>+ Add template</Button> : null}</div>
        {loadingRefs ? <p>Loading templates…</p> : templates.length === 0 ? <p className="mcert-empty">No templates yet.</p> :
          <ul className="mcert-template-list">{templates.map((t) => <li key={t.id} className={t.isActive ? '' : 'is-inactive'}>
            <div><strong>{t.name}</strong> <small>{t.code} · {CERTIFICATE_TYPE_LABELS[t.certificateType]}</small>{t.description && <p>{t.description}</p>}</div>
            <div className="mcert-row-actions">
              <Badge tone={t.isActive ? 'success' : 'neutral'}>{t.isActive ? 'active' : 'inactive'}</Badge>
              {canManageTemplates && <><Button size="sm" variant="ghost" onClick={() => editTemplate(t)}>Edit</Button><Button size="sm" variant="ghost" onClick={() => void toggleTemplate(t)}>{t.isActive ? 'Deactivate' : 'Activate'}</Button></>}
            </div>
          </li>)}</ul>}
      </section>
      <section className="mcert-card">
        {canManageTemplates ? <>
          <h2>{editingTemplate ? `Edit ${editingTemplate.code}` : 'New template'}</h2>
          <form className="mcert-form" onSubmit={(e) => void submitTemplate(e)}>
            <label>Code<input required maxLength={40} pattern="[A-Za-z0-9_\-]+" disabled={Boolean(editingTemplate)} value={templateForm.code} onChange={(e) => setTemplateForm({ ...templateForm, code: e.target.value })} /></label>
            <label>Type<select value={templateForm.certificateType} onChange={(e) => setTemplateForm({ ...templateForm, certificateType: e.target.value as CertificateType })}>{CERTIFICATE_TYPES.map((t) => <option key={t} value={t}>{CERTIFICATE_TYPE_LABELS[t]}</option>)}</select></label>
            <label className="mcert-wide">Name<input required maxLength={160} value={templateForm.name} onChange={(e) => setTemplateForm({ ...templateForm, name: e.target.value })} /></label>
            <label className="mcert-wide">Description<input maxLength={255} value={templateForm.description} onChange={(e) => setTemplateForm({ ...templateForm, description: e.target.value })} /></label>
            <label className="mcert-wide">Body<textarea ref={bodyRef} required rows={10} maxLength={20000} value={templateForm.body} onChange={(e) => setTemplateForm({ ...templateForm, body: e.target.value })} /></label>
            <div className="mcert-wide mcert-chips" aria-label="Insert placeholder">{placeholders.map((p) => <button type="button" key={p.key} title={p.description} onClick={() => insertPlaceholder(p.token)}>{p.token}</button>)}</div>
            <label className="mcert-check"><input type="checkbox" checked={templateForm.isActive} onChange={(e) => setTemplateForm({ ...templateForm, isActive: e.target.checked })} /> Active</label>
            <div className="mcert-wide mcert-actions"><Button type="submit" disabled={busy}>{busy ? 'Saving…' : editingTemplate ? 'Save template' : 'Create template'}</Button>{editingTemplate && <Button type="button" variant="ghost" onClick={() => { setEditingTemplate(null); setTemplateForm(blankTemplate); }}>Cancel</Button>}</div>
            <p className="mcert-wide mcert-hint">Editing a template never changes certificates already issued; their text is frozen at issue time.</p>
          </form>
        </> : <><h2>Available placeholders</h2><ul className="mcert-placeholder-list">{placeholders.map((p) => <li key={p.key}><code>{p.token}</code> {p.description}</li>)}</ul></>}
      </section>
    </div>}

    <Modal open={Boolean(viewing)} title={viewing ? `${viewing.certificateNumber} · ${viewing.title}` : ''} onClose={() => setViewing(null)}
      footer={viewing && <>{viewing.status === 'issued' && <Button onClick={() => void printCertificate(viewing)}>{viewing.printCount > 0 ? 'Reprint' : 'Print'}</Button>}<Button variant="ghost" onClick={() => setViewing(null)}>Close</Button></>}>
      {viewing && <>
        <p className="mcert-hint">Issued by {viewing.issuedByName ?? '—'} · printed {viewing.printCount} time{viewing.printCount === 1 ? '' : 's'}{viewing.lastPrintedAt ? ` (last ${fmtDateTime(viewing.lastPrintedAt)})` : ''}</p>
        {viewing.status === 'revoked' && <Alert tone="warning">Revoked {fmtDateTime(viewing.revokedAt)} by {viewing.revokedByName ?? '—'}: {viewing.revokeReason}</Alert>}
        <CertificatePrint cert={viewing} letterhead={letterhead} paper={paper} preview />
      </>}
    </Modal>

    <Modal open={Boolean(revoking)} size="sm" title="Revoke certificate" onClose={() => setRevoking(null)}
      footer={<><Button variant="ghost" onClick={() => setRevoking(null)} disabled={busy}>Cancel</Button><Button variant="danger" disabled={busy || revokeReason.trim().length < 3} onClick={() => void submitRevoke()}>{busy ? 'Revoking…' : 'Revoke'}</Button></>}>
      <p>Revoke <strong>{revoking?.certificateNumber}</strong> for {revoking?.patient?.name}? A revoked certificate cannot be printed again.</p>
      <label className="mcert-modal-field">Reason<textarea rows={3} maxLength={500} value={revokeReason} onChange={(e) => setRevokeReason(e.target.value)} /></label>
    </Modal>

    {printing && <div className="mcert-print-root" aria-hidden="true">
      <style>{`@page { size: ${paper} portrait; margin: ${paper === 'A5' ? '10mm' : '15mm'}; }`}</style>
      <CertificatePrint cert={printing} letterhead={letterhead} paper={paper} />
    </div>}
  </div>;
}

export default MedicalCertificatesPage;
