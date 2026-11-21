import type { Vitals, VitalsInput } from './opConsult.api';

export type VitalsDraft = Record<'chiefComplaint' | 'bpSystolic' | 'bpDiastolic' | 'pulseRate' | 'temperatureF' | 'spo2' | 'respiratoryRate' | 'weightKg' | 'heightCm' | 'bloodSugarMgDl', string>;

export const emptyVitals = (): VitalsDraft => ({ chiefComplaint: '', bpSystolic: '', bpDiastolic: '', pulseRate: '', temperatureF: '', spo2: '', respiratoryRate: '', weightKg: '', heightCm: '', bloodSugarMgDl: '' });

export const vitalsToDraft = (v: Vitals | null | undefined): VitalsDraft => {
  const draft = emptyVitals();
  if (!v) return draft;
  for (const key of Object.keys(draft) as Array<keyof VitalsDraft>) draft[key] = v[key] === null || v[key] === undefined ? '' : String(v[key]);
  return draft;
};

const FIELDS: Array<{ key: Exclude<keyof VitalsDraft, 'chiefComplaint'>; label: string; unit: string; min: number; max: number; step?: string; integer?: boolean }> = [
  { key: 'bpSystolic', label: 'BP systolic', unit: 'mmHg', min: 50, max: 300, integer: true },
  { key: 'bpDiastolic', label: 'BP diastolic', unit: 'mmHg', min: 30, max: 200, integer: true },
  { key: 'pulseRate', label: 'Pulse', unit: '/min', min: 20, max: 250, integer: true },
  { key: 'temperatureF', label: 'Temperature', unit: '°F', min: 90, max: 110, step: '0.1' },
  { key: 'spo2', label: 'SpO2', unit: '%', min: 50, max: 100, integer: true },
  { key: 'respiratoryRate', label: 'Resp. rate', unit: '/min', min: 5, max: 80, integer: true },
  { key: 'weightKg', label: 'Weight', unit: 'kg', min: 0.5, max: 400, step: '0.1' },
  { key: 'heightCm', label: 'Height', unit: 'cm', min: 30, max: 250, step: '0.1' },
  { key: 'bloodSugarMgDl', label: 'Blood sugar (RBS)', unit: 'mg/dL', min: 20, max: 800, integer: true },
];

/** Checks the draft and turns it into the API payload. Returns an error message instead when something is off. */
export function draftToVitals(draft: VitalsDraft): { value: VitalsInput } | { error: string } {
  const value: VitalsInput = { chiefComplaint: draft.chiefComplaint.trim() || null };
  for (const field of FIELDS) {
    const raw = draft[field.key].trim();
    if (!raw) { value[field.key] = null; continue; }
    const n = Number(raw);
    if (!Number.isFinite(n) || n < field.min || n > field.max || (field.integer && !Number.isInteger(n))) {
      return { error: `${field.label} should be ${field.integer ? 'a whole number ' : ''}between ${field.min} and ${field.max} ${field.unit}` };
    }
    value[field.key] = n;
  }
  if ((value.bpSystolic == null) !== (value.bpDiastolic == null)) return { error: 'Enter both BP values (systolic and diastolic)' };
  if (value.bpSystolic != null && value.bpDiastolic != null && value.bpSystolic <= value.bpDiastolic) return { error: 'Systolic BP must be higher than diastolic' };
  return { value };
}

export function bmi(draft: VitalsDraft) {
  const w = Number(draft.weightKg); const h = Number(draft.heightCm) / 100;
  return w > 0 && h > 0.3 ? (w / (h * h)).toFixed(1) : '';
}

/** Vitals and complaint inputs; large touch targets for tablets. */
export function VitalsFields({ value, onChange, disabled, showComplaint = true }: { value: VitalsDraft; onChange: (next: VitalsDraft) => void; disabled?: boolean; showComplaint?: boolean }) {
  const set = (key: keyof VitalsDraft, v: string) => onChange({ ...value, [key]: v });
  const bmiValue = bmi(value);
  return <div className="vitals-fields">
    {showComplaint ? <label className="vitals-fields__complaint"><span>Chief complaint</span>
      <textarea rows={2} maxLength={500} value={value.chiefComplaint} disabled={disabled} placeholder="e.g. Fever for 3 days, cough" onChange={(e) => set('chiefComplaint', e.target.value)} /></label> : null}
    <div className="vitals-fields__grid">
      {FIELDS.map((field) => <label key={field.key}><span>{field.label}</span>
        <div className="vitals-fields__input"><input type="number" inputMode="decimal" min={field.min} max={field.max} step={field.step ?? '1'} value={value[field.key]} disabled={disabled} onChange={(e) => set(field.key, e.target.value)} /><em>{field.unit}</em></div>
      </label>)}
      <div className="vitals-fields__bmi"><span>BMI</span><strong>{bmiValue || '—'}</strong></div>
    </div>
  </div>;
}

/** One-line vitals summary for lists. */
export function vitalsSummary(v: Vitals | null | undefined) {
  if (!v) return '';
  return [
    v.bpSystolic && v.bpDiastolic ? `BP ${v.bpSystolic}/${v.bpDiastolic}` : null,
    v.pulseRate ? `P ${v.pulseRate}` : null,
    v.temperatureF ? `T ${v.temperatureF}°F` : null,
    v.spo2 ? `SpO2 ${v.spo2}%` : null,
    v.weightKg ? `Wt ${v.weightKg}kg` : null,
    v.bloodSugarMgDl ? `RBS ${v.bloodSugarMgDl}` : null,
  ].filter(Boolean).join(' · ');
}
