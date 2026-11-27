import { useState, type FormEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { getErrorMessage } from '../../lib/api';
import { AdviceSections, ClinicalSections, MedicinesTable, sectionsFromReport, sectionsPayload } from './DischargeSections';
import { inpatientApi, type DischargeReport } from './inpatient.api';

/**
 * Correct a discharge summary after the patient has gone home. Medicine continue/stop decisions made at discharge
 * stay as recorded; everything printed in the text sections can be changed. A short reason is required and the
 * previous text is kept in the patient's audit log.
 */
export function DischargeSummaryEditForm({ report, onCancel, onSaved }: { report: DischargeReport; onCancel: () => void; onSaved: () => void }) {
  const [{ values: initialValues, meds: initialMeds }] = useState(() => sectionsFromReport(report.admission));
  const [values, setValues] = useState(initialValues);
  const [meds, setMeds] = useState(initialMeds);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (values.dischargeSummary.trim().length < 2) { setError('Write the course in hospital'); return; }
    if (reason.trim().length < 3) { setError('Say briefly what you corrected'); return; }
    setSaving(true); setError('');
    try { await inpatientApi.updateDischargeSummary(report.admission.id, { ...sectionsPayload(values, meds), reason: reason.trim() }); onSaved(); }
    catch (err) { setError(getErrorMessage(err, 'Unable to save the discharge summary')); setSaving(false); }
  };
  return <form className="ds-edit" onSubmit={(e) => void save(e)}>
    <div className="inpatient-discharge-sheet__body">
      {error ? <Alert tone="error">{error}</Alert> : null}
      <p className="ds-edit__note">Medicine continue / stop decisions made at discharge stay as recorded. Lab, scan and surgery results are added to the printout automatically.</p>
      <div className="inpatient-form-grid">
        <ClinicalSections v={values} set={setValues} />
        <MedicinesTable meds={meds} setMeds={setMeds} />
        <AdviceSections v={values} set={setValues} />
        <label className="inpatient-textarea"><span>What did you correct? *</span><input required minLength={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Added past history and treatment given" /></label>
      </div>
    </div>
    <div className="inpatient-modal__footer inpatient-discharge-sheet__actions"><Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button><Button type="submit" loading={saving}>Save summary</Button></div>
  </form>;
}
