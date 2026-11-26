import { useState } from 'react';
import { getErrorMessage } from '../../lib/api';
import type { Patient, PatientGender } from '../../types';
import { patientsApi } from './patients.api';
import './QuickRegisterPatient.css';

/**
 * Registers a new patient right where they are needed (ER triage, direct admission) so they get a UHID
 * without leaving the screen. Full details can be completed later from the patient record.
 */
export function QuickRegisterPatient({ onCreated, onCancel }: { onCreated: (patient: Patient) => void; onCancel: () => void }) {
  const [form, setForm] = useState({ firstName: '', lastName: '', gender: '', age: '', mobile: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));

  const save = async () => {
    setError('');
    if (form.firstName.trim().length < 1) { setError('Enter the first name.'); return; }
    if (!form.gender) { setError('Choose the gender.'); return; }
    if (form.age === '' || Number(form.age) < 0 || Number(form.age) > 150) { setError('Enter the age in years (approximate is fine).'); return; }
    if (!/^[0-9+\-\s()]{8,20}$/.test(form.mobile.trim())) { setError('Enter a valid mobile number.'); return; }
    setSaving(true);
    try {
      const matches = await patientsApi.checkDuplicates({ firstName: form.firstName.trim(), lastName: form.lastName.trim() || null, mobileNumber: form.mobile.trim() });
      if (matches.length) { setError('This patient may already be registered. Search by mobile number and pick them instead.'); return; }
      const patient = await patientsApi.create({
        firstName: form.firstName.trim(), lastName: form.lastName.trim() || null, gender: form.gender as PatientGender,
        ageYears: Number(form.age), ageIsApproximate: true, contact: { mobileNumber: form.mobile.trim() }, createVisit: false,
      });
      onCreated(patient);
    } catch (err) { setError(getErrorMessage(err, 'Unable to register the patient')); } finally { setSaving(false); }
  };

  // Not a <form>: it sits inside the ER / admission form and must not submit it.
  return <div className="quick-register">
    <div className="quick-register__head"><strong>New patient</strong><span>A UHID is created now; complete other details later from the patient record.</span></div>
    {error ? <p className="quick-register__error" role="alert">{error}</p> : null}
    <div className="quick-register__grid">
      <label>First name *<input value={form.firstName} maxLength={80} onChange={(e) => set('firstName', e.target.value)} autoFocus /></label>
      <label>Last name<input value={form.lastName} maxLength={80} onChange={(e) => set('lastName', e.target.value)} /></label>
      <label>Gender *<select value={form.gender} onChange={(e) => set('gender', e.target.value)}><option value="">Select</option><option value="male">Male</option><option value="female">Female</option><option value="transgender">Transgender</option><option value="other">Other</option></select></label>
      <label>Age (years) *<input type="number" min="0" max="150" value={form.age} onChange={(e) => set('age', e.target.value)} /></label>
      <label>Mobile *<input type="tel" maxLength={20} value={form.mobile} onChange={(e) => set('mobile', e.target.value)} /></label>
    </div>
    <div className="quick-register__actions">
      <button type="button" className="quick-register__cancel" onClick={onCancel} disabled={saving}>Cancel</button>
      <button type="button" className="quick-register__save" onClick={() => void save()} disabled={saving}>{saving ? 'Registering…' : 'Register and select'}</button>
    </div>
  </div>;
}
