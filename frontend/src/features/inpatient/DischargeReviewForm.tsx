import { PHARMACY_BILLING } from '../../lib/features';
import { useEffect, useState, type FormEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Loader } from '../../components/ui/Loader';
import { Select } from '../../components/ui/Select';
import { getErrorMessage } from '../../lib/api';
import { inpatientApi, type Admission, type AdmissionDues, type AdmissionMedicationReview, type DischargePayload, type MedicationOrder } from './inpatient.api';
import { homeMedicationApi, type HomeMedication } from '../clinical/homeMedication.api';
import { prescriptionsApi } from '../clinical/prescriptions.api';
import type { DischargeMedicine } from './inpatient.api';

/** Common ways doctors write frequency; any other text can be typed. */
const FREQUENCIES = ['1-0-1', '1-0-0', '0-0-1', '0-1-0', '1-1-1', '1-1-1-1', 'Once a week', 'SOS (when needed)'];
type MedRow = { key: number; medicineName: string; dose: string; frequency: string; timing: string; days: string; instructions: string };
const blankMed = (key: number): MedRow => ({ key, medicineName: '', dose: '', frequency: '1-0-1', timing: 'After food', days: '5', instructions: '' });

const inrFmt = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(n);

type Decision = { decision: '' | 'continue' | 'stop'; instructions: string; reason: string; changeReason: string };

export function DischargeReviewForm({ admission, saving, submitError, onClose, onSubmit }: { admission: Admission; saving: boolean; submitError: string; onClose: () => void; onSubmit: (payload: DischargePayload) => void }) {
  const [form, setForm] = useState({ dischargeSummary: '', dischargeDiagnosis: admission.diagnosis || '', dischargeMedications: '', followUpInstructions: '' });
  // Sections of the printed discharge summary (all optional except the summary itself).
  const [details, setDetails] = useState({ presentingComplaints: admission.diagnosis || '', historyAndExamination: '', proceduresDone: '', conditionAtDischarge: 'Stable', dietAndActivity: '', warningSigns: 'Fever, breathlessness, chest pain, bleeding, reduced urine output or any worsening - return to the hospital immediately.', reviewDate: '' });
  // Take-home prescription: starts with one empty row; medicine names come from the hospital's list (any name can be typed).
  const [meds, setMeds] = useState<MedRow[]>([blankMed(1)]);
  const setMed = (key: number, patch: Partial<MedRow>) => setMeds((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const [medNames, setMedNames] = useState<string[]>([]);
  useEffect(() => { prescriptionsApi.listMedications().then((rows) => setMedNames([...new Set(rows.map((r) => r.brandName))].sort())).catch(() => setMedNames([])); }, []);
  const updateDetail = (key: keyof typeof details, value: string) => setDetails((current) => ({ ...current, [key]: value }));
  const [orders, setOrders] = useState<MedicationOrder[]>([]);
  const [homeRows, setHomeRows] = useState<HomeMedication[]>([]);
  const [admissionReview, setAdmissionReview] = useState<AdmissionMedicationReview | null>(null);
  const [decisions, setDecisions] = useState<Record<number, Decision>>({});
  const [homeDecisions, setHomeDecisions] = useState<Record<number, Decision>>({});
  const [loading, setLoading] = useState(true);
  // Money still owed, with pharmacy shown on its own (only for staff who can see bills; otherwise hidden).
  const [dues, setDues] = useState<AdmissionDues | null>(null);
  useEffect(() => { inpatientApi.admissionDues([admission.id]).then((rows) => setDues(rows[0] ?? null)).catch(() => setDues(null)); }, [admission.id]);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    Promise.all([inpatientApi.medicationOrders(admission.id), homeMedicationApi.list(admission.patientId), inpatientApi.admissionMedicationReview(admission.id)]).then(([items, homeItems, savedAdmissionReview]) => {
      if (!active) return;
      setOrders(items);
      // The same medicine prescribed again (e.g. OP prescription and then the discharge prescription): the older copy is
      // pre-set to "Stop - replaced", so the doctor only decides the latest one. The doctor can still change it.
      const newest = new Map<string, number>();
      for (const item of items) { const key = item.medicineName.trim().toLowerCase(); newest.set(key, Math.max(newest.get(key) ?? 0, item.id)); }
      setDecisions(Object.fromEntries(items.map((item) => [item.id, newest.get(item.medicineName.trim().toLowerCase()) !== item.id
        ? { decision: 'stop', instructions: '', reason: `Replaced by the newer prescription of ${item.medicineName}`, changeReason: '' }
        : { decision: '', instructions: '', reason: '', changeReason: '' }])));
      const currentHome = homeItems.filter((item) => item.isCurrent);
      setHomeRows(currentHome);
      setAdmissionReview(savedAdmissionReview);
      setHomeDecisions(Object.fromEntries(currentHome.map((item) => [item.id, { decision: '', instructions: '', reason: '', changeReason: '' }])));
    }).catch((err) => { if (active) setError(getErrorMessage(err, 'Unable to load medication lists')); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [admission.id, admission.patientId]);

  const admissionDecisions = new Map(admissionReview?.items.map((item) => [item.homeMedicationId, item]) ?? []);

  const updateForm = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const updateDecision = (id: number, change: Partial<Decision>) => setDecisions((current) => ({ ...current, [id]: { ...current[id], ...change } }));
  // Choosing Continue / Stop for every medicine is the review itself, so no separate "I reviewed" tick is asked for.
  const ready = !loading && !error && orders.every((order) => {
    const choice = decisions[order.id];
    return choice?.decision === 'continue' ? choice.instructions.trim().length >= 2 : choice?.decision === 'stop' && choice.reason.trim().length >= 5;
  }) && homeRows.every((home) => {
    const choice = homeDecisions[home.id];
    const prior = admissionDecisions.get(home.id);
    return choice?.decision === 'continue' ? choice.instructions.trim().length >= 2 && (!prior || prior.decision === 'continue' || choice.changeReason.trim().length >= 5) : choice?.decision === 'stop' && choice.reason.trim().length >= 5;
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    const medicationReview: DischargePayload['medicationReview'] = orders.map((order) => {
      const choice = decisions[order.id];
      return choice.decision === 'continue'
        ? { prescriptionId: order.id, decision: 'continue', instructions: choice.instructions.trim() }
        : { prescriptionId: order.id, decision: 'stop', reason: choice.reason.trim() };
    });
    const homeMedicationReview: DischargePayload['homeMedicationReview'] = homeRows.map((home) => {
      const choice = homeDecisions[home.id];
      return choice.decision === 'continue'
        ? { homeMedicationId: home.id, decision: 'continue', instructions: choice.instructions.trim(), ...(choice.changeReason.trim() ? { changeReason: choice.changeReason.trim() } : {}) }
        : { homeMedicationId: home.id, decision: 'stop', reason: choice.reason.trim() };
    });
    const cleanDetails = Object.fromEntries(Object.entries(details).map(([k, v]) => [k, v.trim() || null])) as DischargePayload['details'];
    const medications: DischargeMedicine[] = meds.filter((m) => m.medicineName.trim()).map((m) => ({ medicineName: m.medicineName.trim(), dose: m.dose.trim() || null, frequency: m.frequency.trim() || null, timing: m.timing || null, days: m.days.trim() ? Math.max(0, Math.min(365, Math.round(Number(m.days) || 0))) : null, instructions: m.instructions.trim() || null }));
    onSubmit({ ...form, details: { ...cleanDetails, ...(medications.length ? { medications } : {}) }, medicationsReviewed: true, medicationReview, homeMedicationsReviewed: true, homeMedicationReview });
  };

  return <div className="inpatient-modal-backdrop" role="presentation" onClick={onClose}>
    <section className="inpatient-modal" role="dialog" aria-modal="true" aria-labelledby="discharge-form-title" onClick={(event) => event.stopPropagation()}>
      <div className="inpatient-modal__header"><div><span className="inpatient-eyebrow">DISCHARGE REVIEW</span><h2 id="discharge-form-title">Discharge {admission.patientName}</h2><p>{admission.admissionNumber} · Bed {admission.bedNumber}</p></div><button type="button" onClick={onClose} aria-label="Close discharge form">×</button></div>
      <form onSubmit={submit}>
        {submitError && <div className="inpatient-discharge-review__error"><Alert tone="error">{submitError}</Alert></div>}
        {dues ? <div className={`inpatient-discharge-dues ${dues.totalDue > 0 ? 'is-due' : 'is-clear'}`}>
          {PHARMACY_BILLING ? <div><span>Pharmacy</span><strong>{dues.pharmacyDue > 0 ? `Due ${inrFmt(dues.pharmacyDue)}` : 'No pharmacy dues'}</strong>
            {dues.pharmacyDue > 0 ? <small>{dues.pharmacyOnStayBill > 0 ? `${inrFmt(dues.pharmacyOnStayBill)} medicines on this stay's bill` : ''}{dues.pharmacyOnStayBill > 0 && dues.pharmacyUnpaidBills > 0 ? ' · ' : ''}{dues.pharmacyUnpaidBills > 0 ? `${inrFmt(dues.pharmacyUnpaidBills)} unpaid pharmacy counter bills` : ''}</small> : null}</div> : null}
          <div><span>Total to collect</span><strong>{dues.totalDue > 0 ? inrFmt(dues.totalDue) : 'Nothing due'}</strong>{dues.totalDue > 0 ? <small>Collect in Inpatient billing before the patient leaves.</small> : null}</div>
        </div> : null}
        <div className="inpatient-form-grid">
          <label className="inpatient-textarea"><span>Presenting complaints / reason for admission</span><textarea maxLength={5000} rows={2} value={details.presentingComplaints} onChange={(event) => updateDetail('presentingComplaints', event.target.value)} /></label>
          <label className="inpatient-textarea"><span>History and examination findings</span><textarea maxLength={5000} rows={3} value={details.historyAndExamination} onChange={(event) => updateDetail('historyAndExamination', event.target.value)} placeholder="Relevant history, findings on admission" /></label>
          <label className="inpatient-textarea"><span>Course in hospital *</span><textarea required minLength={2} maxLength={10000} rows={4} value={form.dischargeSummary} onChange={(event) => updateForm('dischargeSummary', event.target.value)} placeholder="Treatment given and how the patient progressed. Lab, scan and surgery results are added to the printout automatically." /></label>
          <label className="inpatient-textarea"><span>Final diagnosis</span><textarea maxLength={5000} rows={2} value={form.dischargeDiagnosis} onChange={(event) => updateForm('dischargeDiagnosis', event.target.value)} /></label>
          <label className="inpatient-textarea"><span>Procedures done</span><textarea maxLength={5000} rows={2} value={details.proceduresDone} onChange={(event) => updateDetail('proceduresDone', event.target.value)} placeholder="Bedside procedures, transfusions, etc. Surgeries from the theatre list are added automatically." /></label>
          <label className="inpatient-textarea"><span>Condition at discharge</span><textarea maxLength={5000} rows={1} value={details.conditionAtDischarge} onChange={(event) => updateDetail('conditionAtDischarge', event.target.value)} /></label>
          {loading ? <Loader size="sm" variant="block" label="Loading medicines…" /> : error ? <Alert tone="error">{error}</Alert> : null}
          {/* Shown only when there is a medicine to decide; with none, there is nothing to review. */}
          {!loading && !error && orders.length ? <section className="inpatient-discharge-review">
            <h3>Active prescriptions</h3>
            <p>Continue or stop each one. Stopped medicines are marked stopped in the chart.</p>
            {orders.map((order) => {
              const choice = decisions[order.id];
              return <div className="inpatient-discharge-review__item" key={order.id}>
                <strong>{order.medicineName}</strong><small>{[order.dosage, order.frequency, order.route].filter(Boolean).join(' · ')}</small>{orders.some((o) => o.id > order.id && o.medicineName.trim().toLowerCase() === order.medicineName.trim().toLowerCase()) ? <small className="inpatient-discharge-review__older">Older copy - a newer prescription of this medicine is listed above</small> : null}
                <Select label="Discharge decision" value={choice?.decision || ''} onChange={(event) => updateDecision(order.id, { decision: event.target.value as Decision['decision'] })} options={[{ value: '', label: 'Choose a decision' }, { value: 'continue', label: 'Continue' }, { value: 'stop', label: 'Stop' }]} />
                {choice?.decision === 'continue' && <label className="inpatient-textarea"><span>Instructions on discharge *</span><textarea required minLength={2} maxLength={1000} rows={2} value={choice.instructions} onChange={(event) => updateDecision(order.id, { instructions: event.target.value })} /></label>}
                {choice?.decision === 'stop' && <label className="inpatient-textarea"><span>Reason for stopping *</span><textarea required minLength={5} maxLength={1000} rows={2} value={choice.reason} onChange={(event) => updateDecision(order.id, { reason: event.target.value })} /></label>}
              </div>;
            })}
          </section> : null}
          {!loading && !error && homeRows.length ? <section className="inpatient-discharge-review">
            <h3>Home medicines (reported by the patient)</h3>
            <p>Continue or stop each one. These came from the patient or caregiver, not from a prescription here.</p>
            {!admissionReview?.reviewedAt ? <Alert tone="warning">These were not reviewed at admission. Confirm them with the patient or caregiver.</Alert> : null}
            {homeRows.map((home) => {
              const choice = homeDecisions[home.id];
              const prior = admissionDecisions.get(home.id);
              return <div className="inpatient-discharge-review__item" key={home.id}>
                <strong>{home.medicineName}</strong><small>{[home.dosage, home.frequency, home.route, `Source: ${home.source}${home.sourceDetail ? ` (${home.sourceDetail})` : ''}`].filter(Boolean).join(' · ')}</small>
                {admissionReview?.reviewedAt ? <small>{prior ? `Admission decision: ${prior.decision}${prior.reason ? ` — ${prior.reason}` : ''}` : 'Added to the reported history after admission review; confirm the source and current use.'}</small> : null}
                <Select label="Home medicine decision" value={choice?.decision || ''} onChange={(event) => setHomeDecisions((current) => ({ ...current, [home.id]: { ...current[home.id], decision: event.target.value as Decision['decision'] } }))} options={[{ value: '', label: 'Choose a decision' }, { value: 'continue', label: 'Continue' }, { value: 'stop', label: 'Stop' }]} />
                {choice?.decision === 'continue' && prior && prior.decision !== 'continue' ? <Alert tone="warning">This medicine was {prior.decision} at admission. Confirm the changed plan before discharge.</Alert> : null}
                {choice?.decision === 'continue' && prior && prior.decision !== 'continue' ? <label className="inpatient-textarea"><span>Why is this medicine continued now? *</span><textarea required minLength={5} maxLength={1000} rows={2} value={choice.changeReason} onChange={(event) => setHomeDecisions((current) => ({ ...current, [home.id]: { ...current[home.id], changeReason: event.target.value } }))} /></label> : null}
                {choice?.decision === 'continue' && <label className="inpatient-textarea"><span>Instructions on discharge *</span><textarea required minLength={2} maxLength={1000} rows={2} value={choice.instructions} onChange={(event) => setHomeDecisions((current) => ({ ...current, [home.id]: { ...current[home.id], instructions: event.target.value } }))} /></label>}
                {choice?.decision === 'stop' && <label className="inpatient-textarea"><span>Reason for stopping *</span><textarea required minLength={5} maxLength={1000} rows={2} value={choice.reason} onChange={(event) => setHomeDecisions((current) => ({ ...current, [home.id]: { ...current[home.id], reason: event.target.value } }))} /></label>}
              </div>;
            })}
          </section> : null}
          <section className="discharge-meds" aria-label="Discharge medications">
            <div className="discharge-meds__head"><h3>Discharge medications</h3><small>Medicines to take at home. They print on the discharge summary.</small></div>
            <datalist id="discharge-med-names">{medNames.map((n) => <option key={n} value={n} />)}</datalist>
            <datalist id="discharge-med-freq">{FREQUENCIES.map((f) => <option key={f} value={f} />)}</datalist>
            {meds.length ? <div className="discharge-meds__table"><table>
              <thead><tr><th>Medicine</th><th>Dose</th><th>Frequency</th><th>When</th><th>Days</th><th>Instructions</th><th aria-label="Remove" /></tr></thead>
              <tbody>{meds.map((m, i) => <tr key={m.key}>
                <td><input list="discharge-med-names" value={m.medicineName} placeholder="Type or pick" maxLength={160} aria-label={`Medicine ${i + 1}`} onChange={(e) => setMed(m.key, { medicineName: e.target.value })} /></td>
                <td><input value={m.dose} placeholder="e.g. 500 mg, 1 tab" maxLength={60} aria-label={`Dose ${i + 1}`} onChange={(e) => setMed(m.key, { dose: e.target.value })} /></td>
                <td><input list="discharge-med-freq" value={m.frequency} maxLength={40} aria-label={`Frequency ${i + 1}`} onChange={(e) => setMed(m.key, { frequency: e.target.value })} /></td>
                <td><select value={m.timing} aria-label={`When ${i + 1}`} onChange={(e) => setMed(m.key, { timing: e.target.value })}><option>After food</option><option>Before food</option><option>With food</option><option>At bedtime</option><option value="">—</option></select></td>
                <td><input type="number" min="0" max="365" value={m.days} aria-label={`Days ${i + 1}`} onChange={(e) => setMed(m.key, { days: e.target.value })} /></td>
                <td><input value={m.instructions} placeholder="Optional" maxLength={300} aria-label={`Instructions ${i + 1}`} onChange={(e) => setMed(m.key, { instructions: e.target.value })} /></td>
                <td><button type="button" className="discharge-meds__x" aria-label={`Remove medicine ${i + 1}`} onClick={() => setMeds((rows) => rows.filter((r) => r.key !== m.key))}>×</button></td>
              </tr>)}</tbody>
            </table></div> : null}
            <button type="button" className="discharge-meds__add" onClick={() => setMeds((rows) => [...rows, blankMed(Date.now())])}>+ Add medicine</button>
          </section>
          <label className="inpatient-textarea"><span>Other medication instructions</span><textarea maxLength={5000} rows={2} value={form.dischargeMedications} onChange={(event) => updateForm('dischargeMedications', event.target.value)} /></label>
          <label className="inpatient-textarea"><span>Follow-up instructions</span><textarea maxLength={5000} rows={2} value={form.followUpInstructions} onChange={(event) => updateForm('followUpInstructions', event.target.value)} /></label>
          <label className="inpatient-textarea"><span>Diet and activity advice</span><textarea maxLength={5000} rows={2} value={details.dietAndActivity} onChange={(event) => updateDetail('dietAndActivity', event.target.value)} placeholder="e.g. Soft diet, avoid heavy lifting for 2 weeks" /></label>
          <label className="inpatient-textarea"><span>When to come back immediately</span><textarea maxLength={5000} rows={2} value={details.warningSigns} onChange={(event) => updateDetail('warningSigns', event.target.value)} /></label>
          <label className="inpatient-textarea"><span>Review date</span><input type="date" value={details.reviewDate} onChange={(event) => updateDetail('reviewDate', event.target.value)} /></label>
        </div>
        <div className="inpatient-modal__footer"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" loading={saving} disabled={!ready || saving}>Confirm discharge</Button></div>
      </form>
    </section>
  </div>;
}
