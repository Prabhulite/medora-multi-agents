import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { prescriptionsApi } from '../clinical/prescriptions.api';
import type { DischargeDetails, DischargeMedicine, DischargeReport } from './inpatient.api';

/**
 * The written sections of a discharge summary, shared by the discharge form and the "Edit summary" form so both
 * always offer the same sections and save them the same way.
 */
export type SectionValues = {
  presentingComplaints: string; historyAndExamination: string; pastHistory: string; generalExamination: string;
  dischargeSummary: string; treatmentGiven: string; dischargeDiagnosis: string; proceduresDone: string; conditionAtDischarge: string;
  dischargeMedications: string; followUpInstructions: string; dietAndActivity: string; warningSigns: string; reviewDate: string;
};
export type MedRow = { key: number; medicineName: string; dose: string; frequency: string; timing: string; days: string; instructions: string };

/** Common ways doctors write frequency; any other text can be typed. */
const FREQUENCIES = ['1-0-1', '1-0-0', '0-0-1', '0-1-0', '1-1-1', '1-1-1-1', 'Once a week', 'SOS (when needed)'];
export const blankMed = (key: number): MedRow => ({ key, medicineName: '', dose: '', frequency: '1-0-1', timing: 'After food', days: '5', instructions: '' });
export const DEFAULT_WARNING_SIGNS = 'Fever, breathlessness, chest pain, bleeding, reduced urine output or any worsening - return to the hospital immediately.';

export function emptySections(diagnosis: string | null | undefined): SectionValues {
  return { presentingComplaints: diagnosis || '', historyAndExamination: '', pastHistory: '', generalExamination: '', dischargeSummary: '', treatmentGiven: '', dischargeDiagnosis: diagnosis || '', proceduresDone: '', conditionAtDischarge: 'Stable', dischargeMedications: '', followUpInstructions: '', dietAndActivity: '', warningSigns: DEFAULT_WARNING_SIGNS, reviewDate: '' };
}

/** What is saved today, for the edit form. */
export function sectionsFromReport(a: DischargeReport['admission']): { values: SectionValues; meds: MedRow[] } {
  const d: DischargeDetails = a.details ?? {};
  const t = (v: string | null | undefined) => v ?? '';
  return {
    values: { presentingComplaints: t(d.presentingComplaints), historyAndExamination: t(d.historyAndExamination), pastHistory: t(d.pastHistory), generalExamination: t(d.generalExamination), dischargeSummary: t(a.dischargeSummary), treatmentGiven: t(d.treatmentGiven), dischargeDiagnosis: t(a.dischargeDiagnosis), proceduresDone: t(d.proceduresDone), conditionAtDischarge: t(d.conditionAtDischarge), dischargeMedications: t(a.dischargeMedications), followUpInstructions: t(a.followUpInstructions), dietAndActivity: t(d.dietAndActivity), warningSigns: t(d.warningSigns), reviewDate: t(d.reviewDate) },
    meds: (Array.isArray(d.medications) ? d.medications : []).map((m, i) => ({ key: i + 1, medicineName: m.medicineName, dose: t(m.dose), frequency: t(m.frequency), timing: t(m.timing), days: m.days == null ? '' : String(m.days), instructions: t(m.instructions) })),
  };
}

/** The request body pieces both forms send. Empty sections are saved as "not written". */
export function sectionsPayload(v: SectionValues, meds: MedRow[]) {
  const n = (s: string) => s.trim() || null;
  const medications: DischargeMedicine[] = meds.filter((m) => m.medicineName.trim()).map((m) => ({ medicineName: m.medicineName.trim(), dose: n(m.dose), frequency: n(m.frequency), timing: m.timing || null, days: m.days.trim() ? Math.max(0, Math.min(365, Math.round(Number(m.days) || 0))) : null, instructions: n(m.instructions) }));
  const details: DischargeDetails = { presentingComplaints: n(v.presentingComplaints), historyAndExamination: n(v.historyAndExamination), pastHistory: n(v.pastHistory), generalExamination: n(v.generalExamination), treatmentGiven: n(v.treatmentGiven), proceduresDone: n(v.proceduresDone), conditionAtDischarge: n(v.conditionAtDischarge), dietAndActivity: n(v.dietAndActivity), warningSigns: n(v.warningSigns), reviewDate: n(v.reviewDate), ...(medications.length ? { medications } : {}) };
  return { dischargeSummary: v.dischargeSummary.trim(), dischargeDiagnosis: n(v.dischargeDiagnosis), dischargeMedications: n(v.dischargeMedications), followUpInstructions: n(v.followUpInstructions), details };
}

type SetValues = Dispatch<SetStateAction<SectionValues>>;
function Area({ label, field, v, set, rows = 2, required, placeholder }: { label: string; field: keyof SectionValues; v: SectionValues; set: SetValues; rows?: number; required?: boolean; placeholder?: string }) {
  return <label className="inpatient-textarea"><span>{label}{required ? ' *' : ''}</span><textarea required={required} minLength={required ? 2 : undefined} maxLength={field === 'dischargeSummary' ? 10000 : 5000} rows={rows} value={v[field]} placeholder={placeholder} onChange={(e) => { const value = e.target.value; set((c) => ({ ...c, [field]: value })); }} /></label>;
}

/** History, examination, course, treatment, diagnosis and condition at discharge. */
export function ClinicalSections({ v, set }: { v: SectionValues; set: SetValues }) {
  return <>
    <Area v={v} set={set} field="presentingComplaints" label="Presenting complaints / reason for admission" />
    <Area v={v} set={set} field="historyAndExamination" label="History of present illness" rows={3} placeholder="How the illness started and progressed" />
    <Area v={v} set={set} field="pastHistory" label="Past history" placeholder="e.g. Diabetes 5 yrs, hypertension, previous surgeries, drug history" />
    <Area v={v} set={set} field="generalExamination" label="General examination" rows={3} placeholder="e.g. Conscious, oriented, afebrile; no pallor, icterus, cyanosis, clubbing, oedema; CVS S1 S2 heard; RS clear; P/A soft" />
    <Area v={v} set={set} field="dischargeSummary" label="Course in hospital" rows={4} required placeholder="How the patient progressed. Lab, scan and surgery results are added to the printout automatically." />
    <Area v={v} set={set} field="treatmentGiven" label="Treatment given" rows={3} placeholder="Medicines, fluids, oxygen, transfusions given during the stay" />
    <Area v={v} set={set} field="dischargeDiagnosis" label="Final diagnosis" />
    <Area v={v} set={set} field="proceduresDone" label="Procedures done" placeholder="Bedside procedures, transfusions, etc. Surgeries from the theatre list are added automatically." />
    <Area v={v} set={set} field="conditionAtDischarge" label="Condition at discharge" rows={1} placeholder="e.g. Stable, afebrile, tolerating oral diet" />
  </>;
}

/** Medicines to take at home: printed as a table on the summary. */
export function MedicinesTable({ meds, setMeds }: { meds: MedRow[]; setMeds: Dispatch<SetStateAction<MedRow[]>> }) {
  const [medNames, setMedNames] = useState<string[]>([]);
  useEffect(() => { prescriptionsApi.listMedications().then((rows) => setMedNames([...new Set(rows.map((r) => r.brandName))].sort())).catch(() => setMedNames([])); }, []);
  const setMed = (key: number, patch: Partial<MedRow>) => setMeds((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  return <section className="discharge-meds" aria-label="Discharge medications">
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
  </section>;
}

/** Medication notes, follow-up, diet, warning signs and review date. */
export function AdviceSections({ v, set }: { v: SectionValues; set: SetValues }) {
  return <>
    <Area v={v} set={set} field="dischargeMedications" label="Other medication instructions" />
    <Area v={v} set={set} field="followUpInstructions" label="Follow-up instructions" />
    <Area v={v} set={set} field="dietAndActivity" label="Diet and activity advice" placeholder="e.g. Soft diet, avoid heavy lifting for 2 weeks" />
    <Area v={v} set={set} field="warningSigns" label="When to come back immediately" />
    <label className="inpatient-textarea"><span>Review date</span><input type="date" value={v.reviewDate} onChange={(e) => { const value = e.target.value; set((c) => ({ ...c, reviewDate: value })); }} /></label>
  </>;
}
