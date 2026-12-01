import { PHARMACY_BILLING } from '../../lib/features';
import { useEffect, useState, type FormEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Loader } from '../../components/ui/Loader';
import { Select } from '../../components/ui/Select';
import { getErrorMessage } from '../../lib/api';
import { inpatientApi, type Admission, type AdmissionDues, type AdmissionMedicationReview, type DischargePayload, type MedicationOrder } from './inpatient.api';
import { homeMedicationApi, type HomeMedication } from '../clinical/homeMedication.api';
import { AdviceSections, ClinicalSections, MedicinesTable, blankMed, emptySections, sectionsPayload, type MedRow, type SectionValues } from './DischargeSections';

const inrFmt = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(n);

type Decision = { decision: '' | 'continue' | 'stop'; instructions: string; reason: string; changeReason: string };

export function DischargeReviewForm({ admission, saving, submitError, onClose, onSubmit }: { admission: Admission; saving: boolean; submitError: string; onClose: () => void; onSubmit: (payload: DischargePayload) => void }) {
  // The written sections of the summary (shared with the "Edit summary" form).
  const [values, setValues] = useState<SectionValues>(() => emptySections(admission.diagnosis));
  // Take-home prescription: starts with one empty row; medicine names come from the hospital's list (any name can be typed).
  const [meds, setMeds] = useState<MedRow[]>([blankMed(1)]);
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
      if (items.length) setValues((c) => (c.treatmentGiven ? c : { ...c, treatmentGiven: items.map((o) => [o.medicineName, o.dosage, o.frequency, o.route].filter(Boolean).join(' ')).join('\n') }));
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
    onSubmit({ ...sectionsPayload(values, meds), medicationsReviewed: true, medicationReview, homeMedicationsReviewed: true, homeMedicationReview });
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
          <ClinicalSections v={values} set={setValues} />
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
          <MedicinesTable meds={meds} setMeds={setMeds} />
          <AdviceSections v={values} set={setValues} />
        </div>
        <div className="inpatient-modal__footer"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" loading={saving} disabled={!ready || saving}>Confirm discharge</Button></div>
      </form>
    </section>
  </div>;
}
