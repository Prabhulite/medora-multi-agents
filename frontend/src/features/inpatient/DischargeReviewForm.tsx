import { useEffect, useState, type FormEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Loader } from '../../components/ui/Loader';
import { Select } from '../../components/ui/Select';
import { getErrorMessage } from '../../lib/api';
import { inpatientApi, type Admission, type AdmissionMedicationReview, type DischargePayload, type MedicationOrder } from './inpatient.api';
import { homeMedicationApi, type HomeMedication } from '../clinical/homeMedication.api';

type Decision = { decision: '' | 'continue' | 'stop'; instructions: string; reason: string; changeReason: string };

export function DischargeReviewForm({ admission, saving, submitError, onClose, onSubmit }: { admission: Admission; saving: boolean; submitError: string; onClose: () => void; onSubmit: (payload: DischargePayload) => void }) {
  const [form, setForm] = useState({ dischargeSummary: '', dischargeDiagnosis: admission.diagnosis || '', dischargeMedications: '', followUpInstructions: '' });
  // Sections of the printed discharge summary (all optional except the summary itself).
  const [details, setDetails] = useState({ presentingComplaints: admission.diagnosis || '', historyAndExamination: '', proceduresDone: '', conditionAtDischarge: 'Stable', dietAndActivity: '', warningSigns: 'Fever, breathlessness, chest pain, bleeding, reduced urine output or any worsening - return to the hospital immediately.', reviewDate: '' });
  const updateDetail = (key: keyof typeof details, value: string) => setDetails((current) => ({ ...current, [key]: value }));
  const [orders, setOrders] = useState<MedicationOrder[]>([]);
  const [homeRows, setHomeRows] = useState<HomeMedication[]>([]);
  const [admissionReview, setAdmissionReview] = useState<AdmissionMedicationReview | null>(null);
  const [decisions, setDecisions] = useState<Record<number, Decision>>({});
  const [homeDecisions, setHomeDecisions] = useState<Record<number, Decision>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reviewed, setReviewed] = useState(false);
  const [homeReviewed, setHomeReviewed] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([inpatientApi.medicationOrders(admission.id), homeMedicationApi.list(admission.patientId), inpatientApi.admissionMedicationReview(admission.id)]).then(([items, homeItems, savedAdmissionReview]) => {
      if (!active) return;
      setOrders(items);
      setDecisions(Object.fromEntries(items.map((item) => [item.id, { decision: '', instructions: '', reason: '', changeReason: '' }])));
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
  const ready = reviewed && homeReviewed && !loading && !error && orders.every((order) => {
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
    onSubmit({ ...form, details: cleanDetails, medicationsReviewed: true, medicationReview, homeMedicationsReviewed: true, homeMedicationReview });
  };

  return <div className="inpatient-modal-backdrop" role="presentation" onClick={onClose}>
    <section className="inpatient-modal" role="dialog" aria-modal="true" aria-labelledby="discharge-form-title" onClick={(event) => event.stopPropagation()}>
      <div className="inpatient-modal__header"><div><span className="inpatient-eyebrow">DISCHARGE REVIEW</span><h2 id="discharge-form-title">Discharge {admission.patientName}</h2><p>{admission.admissionNumber} · Bed {admission.bedNumber}</p></div><button type="button" onClick={onClose} aria-label="Close discharge form">×</button></div>
      <form onSubmit={submit}>
        {submitError && <div className="inpatient-discharge-review__error"><Alert tone="error">{submitError}</Alert></div>}
        <div className="inpatient-form-grid">
          <label className="inpatient-textarea"><span>Presenting complaints / reason for admission</span><textarea maxLength={5000} rows={2} value={details.presentingComplaints} onChange={(event) => updateDetail('presentingComplaints', event.target.value)} /></label>
          <label className="inpatient-textarea"><span>History and examination findings</span><textarea maxLength={5000} rows={3} value={details.historyAndExamination} onChange={(event) => updateDetail('historyAndExamination', event.target.value)} placeholder="Relevant history, findings on admission" /></label>
          <label className="inpatient-textarea"><span>Course in hospital *</span><textarea required minLength={2} maxLength={10000} rows={4} value={form.dischargeSummary} onChange={(event) => updateForm('dischargeSummary', event.target.value)} placeholder="Treatment given and how the patient progressed. Lab, scan and surgery results are added to the printout automatically." /></label>
          <label className="inpatient-textarea"><span>Final diagnosis</span><textarea maxLength={5000} rows={2} value={form.dischargeDiagnosis} onChange={(event) => updateForm('dischargeDiagnosis', event.target.value)} /></label>
          <label className="inpatient-textarea"><span>Procedures done</span><textarea maxLength={5000} rows={2} value={details.proceduresDone} onChange={(event) => updateDetail('proceduresDone', event.target.value)} placeholder="Bedside procedures, transfusions, etc. Surgeries from the theatre list are added automatically." /></label>
          <label className="inpatient-textarea"><span>Condition at discharge</span><textarea maxLength={5000} rows={1} value={details.conditionAtDischarge} onChange={(event) => updateDetail('conditionAtDischarge', event.target.value)} /></label>
          <section className="inpatient-discharge-review">
            <h3>Review active prescriptions</h3>
            <p>Choose what happens to each current prescription. Stopped prescriptions are marked stopped in the chart. Continuing a prescription does not create a new take-home prescription.</p>
            {loading ? <Loader size="sm" variant="block" label="Loading prescriptions…" /> : error ? <Alert tone="error">{error}</Alert> : orders.length ? orders.map((order) => {
              const choice = decisions[order.id];
              return <div className="inpatient-discharge-review__item" key={order.id}>
                <strong>{order.medicineName}</strong><small>{[order.dosage, order.frequency, order.route].filter(Boolean).join(' · ')}</small>
                <Select label="Discharge decision" value={choice?.decision || ''} onChange={(event) => updateDecision(order.id, { decision: event.target.value as Decision['decision'] })} options={[{ value: '', label: 'Choose a decision' }, { value: 'continue', label: 'Continue' }, { value: 'stop', label: 'Stop' }]} />
                {choice?.decision === 'continue' && <label className="inpatient-textarea"><span>Instructions on discharge *</span><textarea required minLength={2} maxLength={1000} rows={2} value={choice.instructions} onChange={(event) => updateDecision(order.id, { instructions: event.target.value })} /></label>}
                {choice?.decision === 'stop' && <label className="inpatient-textarea"><span>Reason for stopping *</span><textarea required minLength={5} maxLength={1000} rows={2} value={choice.reason} onChange={(event) => updateDecision(order.id, { reason: event.target.value })} /></label>}
              </div>;
            }) : <p>No active prescriptions were found. Confirm the medication list was reviewed.</p>}
            <label className="inpatient-discharge-review__attestation"><input type="checkbox" checked={reviewed} onChange={(event) => setReviewed(event.target.checked)} /> I reviewed the active medication list and the decisions above.</label>
          </section>
          <section className="inpatient-discharge-review">
            <h3>Review reported home medicines</h3>
            <p>These entries came from the patient, caregiver, or prior records. Compare them with the prescriptions above; they are not verified prescriptions.</p>
            {!loading && !error && (!admissionReview?.reviewedAt ? <Alert tone="warning">No admission medication review was recorded for this stay. Confirm the reported history and all discharge decisions with the patient or another reliable source.</Alert> : <p>Admission history reviewed {new Date(admissionReview.reviewedAt).toLocaleString('en-IN')}. Compare each admission decision with the discharge plan.</p>)}
            {loading ? <Loader size="sm" variant="block" label="Loading home medicines…" /> : homeRows.length ? homeRows.map((home) => {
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
            }) : <p>No current home medicines recorded. Confirm this history with the patient or caregiver.</p>}
            <label className="inpatient-discharge-review__attestation"><input type="checkbox" checked={homeReviewed} onChange={(event) => setHomeReviewed(event.target.checked)} /> I reviewed the reported home medicine history and the decisions above.</label>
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
