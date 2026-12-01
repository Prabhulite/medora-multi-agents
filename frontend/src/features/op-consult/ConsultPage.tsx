import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { PrintDocument } from '../../components/print/PrintDocument';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { PageLoader } from '../../components/ui/Loader';
import { getErrorMessage } from '../../lib/api';
import { AllergyBanner } from '../clinical/AllergyBanner';
import { opConsultApi, type Medicine, type OrderCatalog, type QueueVisit, type RxDetail, type RxSummary, type SafetyReview } from './opConsult.api';
import { PrescriptionSheet } from './PrescriptionSheet';
import { RxPad, linesToItems, newLine, validateLines, type RxLine } from './RxPad';
import { MIN_SAFETY_REASON, RxSafety } from './RxSafety';
import { VitalsFields, draftToVitals, vitalsSummary, vitalsToDraft, type VitalsDraft } from './VitalsFields';
import './OpConsult.css';

/** Common studies offered per imaging type (matched on the type's name); the doctor can also type any study. */
const STUDY_SUGGESTIONS: Array<[RegExp, string[]]> = [
  [/x-?ray|radiograph/i, ['X-ray chest PA view', 'X-ray KUB', 'X-ray lumbar spine AP/Lat', 'X-ray cervical spine AP/Lat', 'X-ray knee AP/Lat', 'X-ray PNS (Waters view)', 'X-ray abdomen erect']],
  [/ultra|usg|sono/i, ['USG abdomen & pelvis', 'USG KUB', 'USG pelvis', 'USG obstetric', 'USG thyroid', 'USG scrotum', 'USG breast']],
  [/\bct\b|computed/i, ['CT brain plain', 'CT brain contrast', 'CT abdomen & pelvis', 'CT chest (HRCT)', 'CT PNS', 'CT KUB']],
  [/mri|magnetic/i, ['MRI brain', 'MRI lumbar spine', 'MRI cervical spine', 'MRI knee', 'MRI shoulder']],
  [/ecg|echo|cardi/i, ['ECG 12 lead', '2D Echo', 'TMT']],
  [/mammo/i, ['Mammography bilateral']],
];
const studySuggestions = (modalityName: string) => STUDY_SUGGESTIONS.find(([pattern]) => pattern.test(modalityName))?.[1] ?? [];
const inr = (value: number) => (value > 0 ? `₹${value.toLocaleString('en-IN')}` : '');
const ADVICE = ['Plenty of oral fluids', 'Adequate rest', 'Avoid oily and spicy food', 'Low salt diet', 'Diabetic diet', 'Steam inhalation', 'Warm saline gargles', 'Review immediately if symptoms worsen'];
const FOLLOW_UPS: Array<[string, number]> = [['3 days', 3], ['5 days', 5], ['1 week', 7], ['2 weeks', 14], ['1 month', 30]];

/** The consultation is done one tab at a time; a tab opens only after the previous one is completed or skipped. */
const STEPS = [
  { key: 'complaint', label: 'Complaint & vitals', canSkip: true },
  { key: 'exam', label: 'Examination', canSkip: true },
  { key: 'diagnosis', label: 'Diagnosis', canSkip: false },
  { key: 'medicines', label: 'Medicines', canSkip: true },
  { key: 'lab', label: 'Laboratory', canSkip: true },
  { key: 'radiology', label: 'Radiology', canSkip: true },
  { key: 'advice', label: 'Advice & review', canSkip: true },
  { key: 'finish', label: 'Review & save', canSkip: false },
] as const;
type StepKey = typeof STEPS[number]['key'];
type StepStatus = 'done' | 'skipped';

const addDays = (days: number) => { const d = new Date(); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const appendItem = (text: string, item: string, sep: string) => (text.split(sep).map((s) => s.trim()).includes(item) ? text : [text.trim(), item].filter(Boolean).join(sep));
const ageSex = (v: QueueVisit) => [v.patientAgeYears === null ? null : `${v.patientAgeYears} yrs`, v.patientGender].filter(Boolean).join(' · ');

export function ConsultPage({ basePath = '' }: { basePath?: string }) {
  const { visitId } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const queuePath = `${basePath || '/op-queue'}${params.get('doctorId') ? `?doctorId=${params.get('doctorId')}` : ''}`;
  const [visit, setVisit] = useState<QueueVisit | null>(null);
  const [medicines, setMedicines] = useState<Medicine[]>([]);
  const [history, setHistory] = useState<RxSummary[]>([]);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  // Prescribing-safety review of the medicines (live), and the doctor's reason when a serious alert is accepted.
  const [safety, setSafety] = useState<SafetyReview | null>(null);
  const [safetyReason, setSafetyReason] = useState('');
  const [vitals, setVitals] = useState<VitalsDraft>(vitalsToDraft(null));
  const [vitalsDirty, setVitalsDirty] = useState(false);
  const [complaint, setComplaint] = useState('');
  const [examination, setExamination] = useState('');
  const [diagnosis, setDiagnosis] = useState('');
  const [investigations, setInvestigations] = useState('');
  const [advice, setAdvice] = useState('');
  const [followUp, setFollowUp] = useState('');
  const [lines, setLines] = useState<RxLine[]>([]);
  const [saved, setSaved] = useState<RxDetail | null>(null);
  const [printing, setPrinting] = useState<RxDetail | null>(null);
  const [step, setStep] = useState(0);
  const [orderCatalog, setOrderCatalog] = useState<OrderCatalog>({ labTests: [], modalities: [] });
  const [labIds, setLabIds] = useState<number[]>([]);
  const [labSearch, setLabSearch] = useState('');
  const [studies, setStudies] = useState<Array<{ modalityId: number; studyName: string }>>([]);
  const [modalityId, setModalityId] = useState<number | null>(null);
  const [studyName, setStudyName] = useState('');
  const [urgent, setUrgent] = useState(false);
  const [stepStatus, setStepStatus] = useState<Partial<Record<StepKey, StepStatus>>>({});

  const id = Number(visitId);
  const load = useCallback(async () => {
    setLoadError('');
    try {
      let current = await opConsultApi.visit(id);
      const [catalog, rx] = await Promise.all([opConsultApi.medicines(), opConsultApi.patientRx(current.patientId)]);
      setVisit(current); setMedicines(catalog); setHistory(rx);
      void opConsultApi.orderCatalog().then(setOrderCatalog).catch(() => undefined);
      setVitals(vitalsToDraft(current.vitals)); setVitalsDirty(false);
      setComplaint(current.vitals.chiefComplaint || '');
      const existing = rx.find((r) => r.visitId === current.id && r.status === 'active');
      if (existing) setSaved(await opConsultApi.rx(existing.id));
    } catch (err) { setLoadError(getErrorMessage(err, 'Unable to open this visit')); }
  }, [id]);
  useEffect(() => { if (Number.isInteger(id) && id > 0) void load(); else setLoadError('Invalid visit'); }, [id, load]);

  // Print once the printable copy is in the page.
  useEffect(() => {
    if (!printing) return;
    const timer = window.setTimeout(() => { window.print(); void opConsultApi.markPrinted(printing.id).catch(() => undefined); }, 150);
    return () => window.clearTimeout(timer);
  }, [printing]);

  const repeat = (rx: RxSummary) => {
    const byId = new Map(medicines.map((m) => [m.id, m]));
    const taken = new Set(lines.map((l) => l.medicine.id));
    const added: RxLine[] = [];
    for (const item of rx.items) {
      const medicine = item.medicationId ? byId.get(item.medicationId) : undefined;
      if (!medicine || taken.has(medicine.id)) continue;
      const [food, ...rest] = (item.instructions || '').split('. ');
      const knownFood = ['After food', 'Before food', 'With food', 'Empty stomach', 'At bedtime'].includes(food);
      added.push(newLine(medicine, { dose: (item.dosage || '1').replace(/ (tab|cap|inj)$/, ''), frequency: item.frequency || undefined, days: item.durationDays || undefined, quantity: item.quantity || undefined, route: item.route, food: knownFood ? food : '', note: knownFood ? rest.join('. ') : item.instructions || '' }));
    }
    setLines((prev) => [...prev, ...added.filter((line) => !prev.some((l) => l.medicine.id === line.medicine.id))]);
    if (!diagnosis.trim()) setDiagnosis(rx.diagnosis);
    setNotice(added.length ? `${added.length} medicine(s) copied from ${rx.rxNumber}. Review doses before saving.` : 'Those medicines are already on the list or no longer in the catalog.');
  };

  const chosenLab = labIds.map((labId) => orderCatalog.labTests.find((t) => t.id === labId)).filter((t): t is OrderCatalog['labTests'][number] => Boolean(t));
  const modalityName = (mid: number) => orderCatalog.modalities.find((m) => m.id === mid)?.name ?? '';
  /** What prints on the prescription under "Investigations": the ordered tests and scans, plus any other tests typed in. */
  const testsText = [...chosenLab.map((t) => t.name), ...studies.map((st) => st.studyName), investigations.trim()].filter(Boolean).join(', ').slice(0, 1000);
  const addStudy = (name: string) => {
    const clean = name.trim();
    if (!modalityId || clean.length < 2) return;
    if (studies.some((st) => st.studyName.toLowerCase() === clean.toLowerCase())) return;
    setStudies((list) => [...list, { modalityId, studyName: clean }]); setStudyName('');
  };

  const save = async (andPrint: boolean) => {
    if (!visit) return;
    setError(''); setNotice('');
    if (!diagnosis.trim() || diagnosis.trim().length < 2) { setError('Enter the diagnosis.'); return; }
    const lineError = validateLines(lines);
    if (lineError) { setError(lineError); return; }
    if (vitalsDirty) {
      const parsed = draftToVitals(vitals);
      if ('error' in parsed) { setError(parsed.error); return; }
    }
    setBusy(true);
    try {
      if (vitalsDirty) {
        const parsed = draftToVitals(vitals) as { value: Parameters<typeof opConsultApi.saveVitals>[1] };
        await opConsultApi.saveVitals(id, { ...parsed.value, chiefComplaint: complaint.trim() || null });
        setVitalsDirty(false);
      }
      const rx = await opConsultApi.createRx({
        patientId: visit.patientId, visitId: visit.id, chiefComplaint: complaint.trim() || null, diagnosis: diagnosis.trim(),
        examinationNotes: examination.trim() || null, investigations: testsText || null, advice: advice.trim() || null,
        followUpDate: followUp || null, completeConsultation: true, items: linesToItems(lines),
        labTestIds: labIds, radiologyStudies: studies, orderPriority: urgent ? 'urgent' : 'routine',
        safetyOverrideReason: lines.length && safetyReason.trim() ? safetyReason.trim() : null,
      });
      setSaved(rx); setLines([]);
      const orders = rx.orders;
      const sent = orders ? orders.laboratory.length + orders.radiology.length : 0;
      setHistory(await opConsultApi.patientRx(visit.patientId).catch(() => history));
      setVisit((v) => (v ? { ...v, queueState: 'checked_out' } : v));
      setNotice(`Prescription ${rx.rxNumber} saved.${sent ? ` ${orders!.laboratory.length} lab test(s) and ${orders!.radiology.length} scan(s) sent to the laboratory / radiology for ${visit.patientName}.` : ''}${orders?.failed.length ? ` Not sent: ${orders.failed.join(', ')}. Order them from the Laboratory / Radiology screen.` : ''}`);
      if (andPrint) setPrinting(rx);
    } catch (err) { setError(getErrorMessage(err, 'Unable to save the prescription')); } finally { setBusy(false); }
  };

  const startConsultation = async () => {
    setBusy(true); setError('');
    try { const started = await opConsultApi.startConsultation(id); setVisit((v) => (v ? { ...v, ...started, vitals: v.vitals } : v)); }
    catch { await load(); } finally { setBusy(false); }
  };

  /** Tabs up to the first one not yet completed or skipped can be opened. */
  const reachable = (() => { let i = 0; while (i < STEPS.length - 1 && stepStatus[STEPS[i].key]) i += 1; return i; })();

  /** What is missing before a tab counts as complete; null when it is complete. */
  const stepProblem = (key: StepKey): string | null => {
    if (key === 'complaint') {
      if (!complaint.trim() && !Object.values(vitals).some((v) => String(v ?? '').trim())) return 'Enter the complaint or vitals, or tap Skip.';
      const parsed = draftToVitals(vitals);
      return 'error' in parsed ? parsed.error : null;
    }
    if (key === 'exam') return examination.trim() ? null : 'Write the examination findings, or tap Skip.';
    if (key === 'diagnosis') return diagnosis.trim().length >= 2 ? null : 'Enter the diagnosis. It is needed for the prescription.';
    if (key === 'medicines') {
      if (!lines.length) return 'Add a medicine, or tap Skip for no medicines.';
      const lineProblem = validateLines(lines);
      if (lineProblem) return lineProblem;
      return safety?.overrideRequired && safetyReason.trim().length < MIN_SAFETY_REASON ? 'There is a serious safety alert. Change the medicines, or write why you are going ahead.' : null;
    }
    if (key === 'lab') return labIds.length || investigations.trim() ? null : 'Choose the lab tests, or tap Skip.';
    if (key === 'radiology') return studies.length ? null : 'Add the X-ray / scan, or tap Skip.';
    if (key === 'advice') return advice.trim() || followUp ? null : 'Add advice or a review date, or tap Skip.';
    return null;
  };

  const goTo = (index: number) => { setError(''); setStep(index); window.scrollTo({ top: 0, behavior: 'smooth' }); };

  const completeStep = async () => {
    const key = STEPS[step].key;
    const problem = stepProblem(key);
    if (problem) { setError(problem); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    if (key === 'complaint' && vitalsDirty) {
      const parsed = draftToVitals(vitals) as { value: Parameters<typeof opConsultApi.saveVitals>[1] };
      setBusy(true);
      try { const next = await opConsultApi.saveVitals(id, { ...parsed.value, chiefComplaint: complaint.trim() || null }); setVisit((v) => (v ? { ...v, vitals: next.vitals } : v)); setVitalsDirty(false); }
      catch (err) { setError(getErrorMessage(err, 'Unable to save vitals')); setBusy(false); return; }
      setBusy(false);
    }
    setStepStatus((current) => ({ ...current, [key]: 'done' }));
    goTo(Math.min(step + 1, STEPS.length - 1));
  };

  const skipStep = () => {
    const key = STEPS[step].key;
    if (key === 'medicines') setLines([]);
    if (key === 'lab') { setLabIds([]); setInvestigations(''); }
    if (key === 'radiology') setStudies([]);
    setStepStatus((current) => ({ ...current, [key]: 'skipped' }));
    goTo(Math.min(step + 1, STEPS.length - 1));
  };

  const finishWithoutRx = async () => {
    if (!visit || !window.confirm('Mark this patient as seen without writing a prescription?')) return;
    setBusy(true); setError('');
    try { await opConsultApi.completeConsultation(visit.id); await goNext(); }
    catch (err) { setError(getErrorMessage(err, 'Unable to finish the consultation')); setBusy(false); }
  };

  const goNext = async () => {
    try {
      const queue = await opConsultApi.doctorQueue({ doctorId: visit?.doctorId ?? undefined });
      const next = queue.rows.find((row) => row.queueState === 'waiting' && row.id !== id);
      navigate(next ? `${basePath}/consult/${next.id}${params.get('doctorId') ? `?doctorId=${params.get('doctorId')}` : ''}` : queuePath);
    } catch { navigate(queuePath); }
  };

  if (loadError) return <div className="op-consult"><Alert tone="error">{loadError}</Alert><Link to={queuePath}>Back to patient queue</Link></div>;
  if (!visit) return <PageLoader label="Opening consultation…" />;
  const closed = visit.queueState === 'checked_out' || visit.queueState === 'cancelled';

  return <div className="op-consult">
    <div className="op-consult__bar">
      <Link to={queuePath} className="op-consult__back">← Patient queue</Link>
      <div className="op-consult__who">
        <span className="op-token">{visit.tokenNumber ?? '—'}</span>
        <div><strong>{visit.patientName}</strong><span>UHID {visit.patientMrdNumber} · {ageSex(visit)}{visit.patientMobile ? ` · ${visit.patientMobile}` : ''}</span></div>
      </div>
      <span className={`op-state op-state--${visit.queueState}`}>{visit.queueState.replace('_', ' ')}</span>
    </div>
    {error ? <Alert tone="error">{error}</Alert> : null}
    {notice ? <Alert tone="success">{notice}</Alert> : null}

    <div className="op-consult__grid">
      <aside className="op-consult__side">
        <section className="op-panel">
          <h2>Visit</h2>
          <dl className="op-facts">
            <div><dt>OP No</dt><dd>{visit.opNumber || visit.visitNumber}</dd></div>
            <div><dt>Checked in</dt><dd>{new Date(visit.checkedInAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}{visit.checkedInByName ? ` by ${visit.checkedInByName}` : ''}</dd></div>
            <div><dt>Purpose</dt><dd>{visit.purposeOfVisit || '—'}</dd></div>
            <div><dt>Doctor</dt><dd>{visit.doctorName || '—'}</dd></div>
          </dl>
          <Link to={`${basePath}/patients/${visit.patientId}`} className="op-link">Open full patient record →</Link>
        </section>
        <AllergyBanner patientId={visit.patientId} />
        <section className="op-panel">
          <h2>Vitals <small>from reception</small></h2>
          <p className={vitalsSummary(visit.vitals) ? '' : 'op-muted'}>{vitalsSummary(visit.vitals) || 'Not recorded. Add them in step 1.'}</p>
        </section>
        <section className="op-panel">
          <h2>Previous prescriptions</h2>
          {history.filter((rx) => rx.visitId !== visit.id).length === 0 ? <p className="op-muted">No earlier prescriptions.</p> : null}
          <ul className="op-history">
            {history.filter((rx) => rx.visitId !== visit.id).slice(0, 8).map((rx) => <li key={rx.id} className={rx.status === 'cancelled' ? 'is-cancelled' : ''}>
              <div className="op-history__head"><strong>{new Date(rx.createdAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</strong><span>{rx.doctorName || ''}</span></div>
              <p>{rx.diagnosis}{rx.status === 'cancelled' ? ' (cancelled)' : ''}</p>
              <p className="op-muted">{rx.items.map((i) => `${i.medicineName} ${i.frequency || ''}`).join(', ')}</p>
              <div className="op-history__actions">
                {rx.status === 'active' && !closed && !saved ? <Button size="sm" variant="secondary" onClick={() => repeat(rx)}>Repeat medicines</Button> : null}
                <Button size="sm" variant="ghost" onClick={() => void opConsultApi.rx(rx.id).then(setPrinting).catch((err) => setError(getErrorMessage(err, 'Unable to load prescription')))}>Print</Button>
              </div>
            </li>)}
          </ul>
        </section>
      </aside>

      <div className="op-consult__main">
        {visit.queueState === 'waiting' && !saved ? <section className="op-panel op-start">
          <h2>{visit.patientName} is waiting</h2>
          <p className="op-muted">Token {visit.tokenNumber ?? '—'} · complaint and vitals from reception are on the left. Start when the patient is with you.</p>
          <Button size="lg" loading={busy} onClick={() => void startConsultation()}>Start consultation</Button>
        </section> : saved ? <section className="op-panel op-saved">
          <div className="op-panel__head"><h2>Prescription {saved.rxNumber} {saved.status === 'cancelled' ? '(cancelled)' : ''}</h2>
            <div className="op-actions">
              <Button onClick={() => setPrinting({ ...saved })}>Print</Button>
              <Button variant="secondary" onClick={() => void goNext()}>Next patient →</Button>
            </div>
          </div>
          <div className="op-saved__preview"><PrescriptionSheet rx={saved} /></div>
          {saved.status === 'active' ? <p className="op-muted">Wrote this by mistake? <button type="button" className="op-linkbtn" onClick={() => {
            const reason = window.prompt('Reason for cancelling this prescription?')?.trim();
            if (!reason) return;
            void opConsultApi.cancelRx(saved.id, reason).then((rx) => { setSaved(null); setNotice(`${rx.rxNumber} cancelled. You can write a new prescription.`); return opConsultApi.patientRx(visit.patientId).then(setHistory); }).catch((err) => setError(getErrorMessage(err, 'Unable to cancel')));
          }}>Cancel it</button> (only before the pharmacy dispenses).</p> : null}
        </section> : <form className="op-panel op-rx op-steps" onSubmit={(e) => { e.preventDefault(); void save(true); }}>
          <nav className="op-steps__tabs" aria-label="Consultation steps">
            {STEPS.map((s, i) => {
              const status = stepStatus[s.key];
              return <button type="button" key={s.key} disabled={i > reachable}
                className={`op-steps__tab ${i === step ? 'is-current' : ''} ${status ? `is-${status}` : ''}`} onClick={() => goTo(i)}>
                <span className="op-steps__num">{status === 'done' ? '✓' : status === 'skipped' ? '–' : i + 1}</span>
                <span>{s.label}</span>
              </button>;
            })}
          </nav>

          <div className="op-steps__body">
            {STEPS[step].key === 'complaint' ? <>
              <label className="op-field"><span>Complaints</span><textarea rows={3} maxLength={500} value={complaint} disabled={busy || closed} onChange={(e) => { setComplaint(e.target.value); setVitalsDirty(true); }} placeholder="Presenting complaints" /></label>
              <VitalsFields value={vitals} showComplaint={false} disabled={busy || closed} onChange={(next) => { setVitals(next); setVitalsDirty(true); }} />
            </> : null}
            {STEPS[step].key === 'exam' ? <label className="op-field"><span>Examination findings</span><textarea rows={6} maxLength={4000} value={examination} disabled={busy || closed} onChange={(e) => setExamination(e.target.value)} placeholder="e.g. Throat congested, chest clear" /></label> : null}
            {STEPS[step].key === 'diagnosis' ? <label className="op-field op-field--strong"><span>Diagnosis *</span><input value={diagnosis} maxLength={500} disabled={busy || closed} onChange={(e) => setDiagnosis(e.target.value)} placeholder="Diagnosis / provisional diagnosis" /></label> : null}
            {STEPS[step].key === 'medicines' ? <><h2 className="op-rx__title">Prescription — Medicines</h2><RxPad medicines={medicines} lines={lines} onChange={setLines} disabled={busy || closed} /><RxSafety patientId={visit.patientId} lines={lines} reason={safetyReason} onReason={setSafetyReason} onReview={setSafety} disabled={busy || closed} /></> : null}
            {STEPS[step].key === 'lab' ? <>
              <h2 className="op-rx__title">Laboratory tests</h2>
              {orderCatalog.labTests.length === 0 ? <p className="op-muted">The laboratory test list is empty. Ask the admin to add tests under Laboratory → Test catalog. You can still type tests below.</p> : <>
                <input className="op-order-search" value={labSearch} onChange={(e) => setLabSearch(e.target.value)} placeholder="Search tests (CBC, sugar, thyroid…)" disabled={busy || closed} aria-label="Search lab tests" />
                <div className="op-order-list">{orderCatalog.labTests.filter((t) => !labSearch.trim().toLowerCase() || `${t.name} ${t.code} ${t.category ?? ''}`.toLowerCase().includes(labSearch.trim().toLowerCase())).map((t) => {
                  const on = labIds.includes(t.id);
                  return <label key={t.id} className={`op-order ${on ? 'is-on' : ''}`}><input type="checkbox" checked={on} disabled={busy || closed} onChange={() => setLabIds((ids) => on ? ids.filter((x) => x !== t.id) : [...ids, t.id])} /><span><strong>{t.name}</strong><small>{[t.category, inr(t.price)].filter(Boolean).join(' · ')}</small></span></label>;
                })}</div>
              </>}
              {chosenLab.length ? <p className="op-order-picked"><strong>{chosenLab.length} selected:</strong> {chosenLab.map((t) => t.name).join(', ')}</p> : null}
              <label className="op-field"><span>Other tests (printed on the prescription only)</span><input value={investigations} maxLength={500} disabled={busy || closed} onChange={(e) => setInvestigations(e.target.value)} placeholder="Tests not in the list" /></label>
              <label className="op-order-urgent"><input type="checkbox" checked={urgent} disabled={busy || closed} onChange={(e) => setUrgent(e.target.checked)} /> Urgent</label>
            </> : null}
            {STEPS[step].key === 'radiology' ? <>
              <h2 className="op-rx__title">X-ray &amp; scans</h2>
              {orderCatalog.modalities.length === 0 ? <p className="op-muted">No imaging types are set up yet (X-ray, USG, CT…). Ask the admin to add them; until then tap Skip.</p> : <>
                <div className="op-chips">{orderCatalog.modalities.map((m) => <button type="button" key={m.id} className={`rx-chip ${modalityId === m.id ? 'is-on' : ''}`} disabled={busy || closed} onClick={() => setModalityId(m.id)}>{m.name}{m.price > 0 ? ` · ${inr(m.price)}` : ''}</button>)}</div>
                {modalityId ? <>
                  <div className="op-order-add"><input value={studyName} maxLength={160} disabled={busy || closed} onChange={(e) => setStudyName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addStudy(studyName); } }} placeholder={`${modalityName(modalityId)} study, e.g. ${studySuggestions(modalityName(modalityId))[0] ?? 'region / view'}`} aria-label="Study name" /><Button type="button" disabled={busy || closed || studyName.trim().length < 2} onClick={() => addStudy(studyName)}>Add</Button></div>
                  <div className="op-chips">{studySuggestions(modalityName(modalityId)).map((name) => <button type="button" key={name} className="rx-chip" disabled={busy || closed || studies.some((st) => st.studyName === name)} onClick={() => addStudy(name)}>{name}</button>)}</div>
                </> : <p className="op-muted">Choose the type first.</p>}
              </>}
              {studies.length ? <ul className="op-order-studies">{studies.map((st) => <li key={st.studyName}><span><strong>{st.studyName}</strong><small>{modalityName(st.modalityId)}</small></span><button type="button" className="op-linkbtn" disabled={busy || closed} onClick={() => setStudies((list) => list.filter((x) => x !== st))}>Remove</button></li>)}</ul> : null}
              <label className="op-order-urgent"><input type="checkbox" checked={urgent} disabled={busy || closed} onChange={(e) => setUrgent(e.target.checked)} /> Urgent</label>
            </> : null}
            {STEPS[step].key === 'advice' ? <>
              <label className="op-field"><span>Advice</span><textarea rows={3} maxLength={4000} value={advice} disabled={busy || closed} onChange={(e) => setAdvice(e.target.value)} placeholder="Advice to the patient" /></label>
              <div className="op-chips">{ADVICE.map((t) => <button type="button" key={t} className="rx-chip" disabled={busy || closed} onClick={() => setAdvice((v) => appendItem(v, t, '. '))}>{t}</button>)}</div>
              <div className="op-followup"><span>Review after</span>
                {FOLLOW_UPS.map(([label, days]) => <button type="button" key={label} className={`rx-chip ${followUp === addDays(days) ? 'is-on' : ''}`} disabled={busy || closed} onClick={() => setFollowUp(followUp === addDays(days) ? '' : addDays(days))}>{label}</button>)}
                <input type="date" value={followUp} min={addDays(0)} disabled={busy || closed} onChange={(e) => setFollowUp(e.target.value)} aria-label="Follow-up date" />
              </div>
            </> : null}
            {STEPS[step].key === 'finish' ? <dl className="op-summary">
              {([
                ['complaint', 'Complaint & vitals', [complaint.trim(), vitalsSummary(visit.vitals)].filter(Boolean).join(' · ')],
                ['exam', 'Examination', examination.trim()],
                ['diagnosis', 'Diagnosis', diagnosis.trim()],
                ['medicines', 'Medicines', lines.map((l) => `${l.medicine.brandName} ${l.frequency} × ${l.days} days`).join(', ')],
                ['lab', 'Laboratory', [chosenLab.map((t) => t.name).join(', '), investigations.trim()].filter(Boolean).join(' · ') + (chosenLab.length && urgent ? ' (urgent)' : '')],
                ['radiology', 'Radiology', studies.map((st) => st.studyName).join(', ') + (studies.length && urgent ? ' (urgent)' : '')],
                ['advice', 'Advice & review', [advice.trim(), followUp ? `Review on ${new Date(followUp).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}` : ''].filter(Boolean).join(' · ')],
              ] as Array<[StepKey, string, string]>).map(([key, label, text]) => <div key={key}>
                <dt>{label} <button type="button" className="op-linkbtn" onClick={() => goTo(STEPS.findIndex((s) => s.key === key))}>Edit</button></dt>
                <dd className={text ? '' : 'op-muted'}>{text || (stepStatus[key] === 'skipped' ? 'Skipped' : '—')}</dd>
              </div>)}
            </dl> : null}
          </div>

          {closed ? <Alert tone="warning">This visit is closed. Prescriptions can only be written for an open visit.</Alert> : STEPS[step].key === 'finish' ? <div className="op-actions op-actions--sticky">
            <Button type="button" size="lg" variant="secondary" disabled={busy} onClick={() => goTo(step - 1)}>← Back</Button>
            <Button type="submit" size="lg" loading={busy}>Save &amp; print</Button>
            <Button type="button" size="lg" variant="secondary" disabled={busy} onClick={() => void save(false)}>Save only</Button>
            <Button type="button" size="lg" variant="ghost" disabled={busy} onClick={() => void finishWithoutRx()}>Seen, no prescription</Button>
          </div> : <div className="op-actions op-actions--sticky op-steps__nav">
            {step > 0 ? <Button type="button" size="lg" variant="secondary" disabled={busy} onClick={() => goTo(step - 1)}>← Back</Button> : <span />}
            <div className="op-actions">
              {STEPS[step].canSkip ? <Button type="button" size="lg" variant="ghost" disabled={busy} onClick={skipStep}>Skip</Button> : null}
              <Button type="button" size="lg" loading={busy} onClick={() => void completeStep()}>{step === STEPS.length - 2 ? 'Review →' : 'Next →'}</Button>
            </div>
          </div>}
        </form>}
      </div>
    </div>
    {printing ? <PrintDocument><PrescriptionSheet rx={printing} /></PrintDocument> : null}
  </div>;
}

export default ConsultPage;
