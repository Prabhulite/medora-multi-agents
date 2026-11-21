import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { PrintDocument } from '../../components/print/PrintDocument';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { PageLoader } from '../../components/ui/Loader';
import { getErrorMessage } from '../../lib/api';
import { AllergyBanner } from '../clinical/AllergyBanner';
import { opConsultApi, type Medicine, type QueueVisit, type RxDetail, type RxSummary } from './opConsult.api';
import { PrescriptionSheet } from './PrescriptionSheet';
import { RxPad, linesToItems, newLine, validateLines, type RxLine } from './RxPad';
import { VitalsFields, draftToVitals, vitalsToDraft, type VitalsDraft } from './VitalsFields';
import './OpConsult.css';

const INVESTIGATIONS = ['CBC', 'RBS', 'FBS / PPBS', 'HbA1c', 'Urine routine', 'LFT', 'RFT', 'Lipid profile', 'Thyroid profile', 'Dengue NS1', 'Widal', 'X-ray chest', 'ECG', 'USG abdomen'];
const ADVICE = ['Plenty of oral fluids', 'Adequate rest', 'Avoid oily and spicy food', 'Low salt diet', 'Diabetic diet', 'Steam inhalation', 'Warm saline gargles', 'Review immediately if symptoms worsen'];
const FOLLOW_UPS: Array<[string, number]> = [['3 days', 3], ['5 days', 5], ['1 week', 7], ['2 weeks', 14], ['1 month', 30]];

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

  const id = Number(visitId);
  const load = useCallback(async () => {
    setLoadError('');
    try {
      let current = await opConsultApi.visit(id);
      if (current.queueState === 'waiting') current = await opConsultApi.startConsultation(id).catch(() => opConsultApi.visit(id));
      const [catalog, rx] = await Promise.all([opConsultApi.medicines(), opConsultApi.patientRx(current.patientId)]);
      setVisit(current); setMedicines(catalog); setHistory(rx);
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

  const saveVitals = async () => {
    const parsed = draftToVitals(vitals);
    if ('error' in parsed) { setError(parsed.error); return; }
    setBusy(true); setError('');
    try { const next = await opConsultApi.saveVitals(id, parsed.value); setVisit((v) => (v ? { ...v, vitals: next.vitals } : v)); setVitalsDirty(false); setNotice('Vitals saved.'); }
    catch (err) { setError(getErrorMessage(err, 'Unable to save vitals')); } finally { setBusy(false); }
  };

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
        examinationNotes: examination.trim() || null, investigations: investigations.trim() || null, advice: advice.trim() || null,
        followUpDate: followUp || null, completeConsultation: true, items: linesToItems(lines),
      });
      setSaved(rx); setLines([]);
      setHistory(await opConsultApi.patientRx(visit.patientId).catch(() => history));
      setVisit((v) => (v ? { ...v, queueState: 'seen' } : v));
      setNotice(`Prescription ${rx.rxNumber} saved.`);
      if (andPrint) setPrinting(rx);
    } catch (err) { setError(getErrorMessage(err, 'Unable to save the prescription')); } finally { setBusy(false); }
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
          <div className="op-panel__head"><h2>Vitals <small>from reception</small></h2>{vitalsDirty ? <Button size="sm" variant="secondary" onClick={() => void saveVitals()} disabled={busy}>Save vitals</Button> : null}</div>
          <VitalsFields value={vitals} showComplaint={false} disabled={busy || closed} onChange={(next) => { setVitals(next); setVitalsDirty(true); }} />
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
        {saved ? <section className="op-panel op-saved">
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
        </section> : <form className="op-panel op-rx" onSubmit={(e) => { e.preventDefault(); void save(true); }}>
          <div className="op-rx__two">
            <label className="op-field"><span>Complaints</span><textarea rows={2} maxLength={500} value={complaint} disabled={busy || closed} onChange={(e) => { setComplaint(e.target.value); }} placeholder="Presenting complaints" /></label>
            <label className="op-field"><span>Examination findings</span><textarea rows={2} maxLength={4000} value={examination} disabled={busy || closed} onChange={(e) => setExamination(e.target.value)} placeholder="e.g. Throat congested, chest clear" /></label>
          </div>
          <label className="op-field op-field--strong"><span>Diagnosis *</span><input value={diagnosis} maxLength={500} disabled={busy || closed} onChange={(e) => setDiagnosis(e.target.value)} placeholder="Diagnosis / provisional diagnosis" /></label>

          <h2 className="op-rx__title">℞ Medicines</h2>
          <RxPad medicines={medicines} lines={lines} onChange={setLines} disabled={busy || closed} />

          <label className="op-field"><span>Investigations</span><input value={investigations} maxLength={1000} disabled={busy || closed} onChange={(e) => setInvestigations(e.target.value)} placeholder="Tests advised" /></label>
          <div className="op-chips">{INVESTIGATIONS.map((t) => <button type="button" key={t} className="rx-chip" disabled={busy || closed} onClick={() => setInvestigations((v) => appendItem(v, t, ', '))}>{t}</button>)}</div>
          <label className="op-field"><span>Advice</span><textarea rows={2} maxLength={4000} value={advice} disabled={busy || closed} onChange={(e) => setAdvice(e.target.value)} placeholder="Advice to the patient" /></label>
          <div className="op-chips">{ADVICE.map((t) => <button type="button" key={t} className="rx-chip" disabled={busy || closed} onClick={() => setAdvice((v) => appendItem(v, t, '. '))}>{t}</button>)}</div>
          <div className="op-followup"><span>Review after</span>
            {FOLLOW_UPS.map(([label, days]) => <button type="button" key={label} className={`rx-chip ${followUp === addDays(days) ? 'is-on' : ''}`} disabled={busy || closed} onClick={() => setFollowUp(followUp === addDays(days) ? '' : addDays(days))}>{label}</button>)}
            <input type="date" value={followUp} min={addDays(0)} disabled={busy || closed} onChange={(e) => setFollowUp(e.target.value)} aria-label="Follow-up date" />
          </div>

          {closed ? <Alert tone="warning">This visit is closed. Prescriptions can only be written for an open visit.</Alert> : <div className="op-actions op-actions--sticky">
            <Button type="submit" size="lg" loading={busy}>Save &amp; print</Button>
            <Button type="button" size="lg" variant="secondary" disabled={busy} onClick={() => void save(false)}>Save only</Button>
            <Button type="button" size="lg" variant="ghost" disabled={busy} onClick={() => void finishWithoutRx()}>Seen, no prescription</Button>
          </div>}
        </form>}
      </div>
    </div>
    {printing ? <PrintDocument><PrescriptionSheet rx={printing} /></PrintDocument> : null}
  </div>;
}

export default ConsultPage;
