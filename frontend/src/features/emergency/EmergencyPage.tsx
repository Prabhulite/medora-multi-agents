import { QuickRegisterPatient } from '../patients/QuickRegisterPatient';
import { useEffect, useMemo, useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Table, dateSorts, type TableColumn, type TableSort } from '../../components/ui/Table';
import { getErrorMessage } from '../../lib/api';
import { patientsApi } from '../patients/patients.api';
import { inpatientApi, type Bed } from '../inpatient/inpatient.api';
import { doctorsApi, type ConsultantOption } from '../doctors/doctors.api';
import type { Patient } from '../../types';
import { emergencyApi, type CreateEmergencyCasePayload, type EmergencyCase, type TriageCategory } from './emergency.api';
import { useAuth } from '../auth/AuthContext';
import { hasPermission } from '../../lib/permissions';
import { EmergencyBillPanel } from './EmergencyBillPanel';
import './EmergencyPage.css';

const acuityOrder: Record<TriageCategory, number> = { red: 0, yellow: 1, green: 2 };
const acuityTone: Record<TriageCategory, 'danger' | 'warning' | 'success'> = { red: 'danger', yellow: 'warning', green: 'success' };
const patientName = (row: EmergencyCase) => [row.patient?.firstName, row.patient?.middleName, row.patient?.lastName].filter(Boolean).join(' ') || `Patient #${row.patientId}`;

export function EmergencyPage() {
  const [cases, setCases] = useState<EmergencyCase[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [dispositionTarget, setDispositionTarget] = useState<EmergencyCase | null>(null);
  // ER bill (consultation, oxygen per hour, procedures…): billing staff only; goes on the inpatient bill if admitted.
  const { user } = useAuth();
  const canBill = hasPermission(user, 'billing.create') || hasPermission(user, 'inpatient_billing.manage');
  const [billTarget, setBillTarget] = useState<EmergencyCase | null>(null);
  const load = async () => { setLoading(true); setError(''); try { setCases(await emergencyApi.list()); } catch (err) { setError(getErrorMessage(err, 'Unable to load emergency cases')); } finally { setLoading(false); } };
  useEffect(() => { void load(); }, []);
  // Newest case on top by default; "Triage priority" gives the old order (open cases, red first).
  const sortOptions = useMemo<TableSort<EmergencyCase>[]>(() => [
    ...dateSorts<EmergencyCase>((row) => row.triagedAt),
    { key: 'priority', label: 'Triage priority', compare: (a, b) => {
      const aClosed = ['admitted', 'discharged'].includes(a.status) ? 1 : 0;
      const bClosed = ['admitted', 'discharged'].includes(b.status) ? 1 : 0;
      return aClosed - bClosed || acuityOrder[a.triageCategory] - acuityOrder[b.triageCategory] || new Date(a.triagedAt).getTime() - new Date(b.triagedAt).getTime();
    } },
  ], []);
  const updateStatus = async (row: EmergencyCase, status: 'in_care' | 'admitted' | 'discharged', note?: string, admit?: { bedId: number; doctorId: number | null; bedLabel: string }) => {
    setSaving(true); setError(''); setNotice('');
    try { await emergencyApi.updateStatus(row.id, status, note, admit ? { bedId: admit.bedId, doctorId: admit.doctorId } : undefined); setDispositionTarget(null); setNotice(admit ? `Admitted to ${admit.bedLabel}. The patient is now under Inpatient & Beds.` : 'Emergency case updated.'); await load(); }
    catch (err) { setError(getErrorMessage(err, 'Unable to update emergency case')); }
    finally { setSaving(false); }
  };
  const columns = useMemo<TableColumn<EmergencyCase>[]>(() => [
    { key: 'case', header: 'Case', render: (row) => <div><strong>{row.caseNumber}</strong><small>{new Date(row.triagedAt).toLocaleString()}</small></div> },
    { key: 'patient', header: 'Patient', render: (row) => <div><strong>{patientName(row)}</strong><small>{row.patient?.mrdNumber}</small></div> },
    { key: 'triage', header: 'Triage', render: (row) => <Badge tone={acuityTone[row.triageCategory]}>{row.triageCategory.toUpperCase()}</Badge> },
    { key: 'complaint', header: 'Chief complaint', render: (row) => <span>{row.chiefComplaint}</span> },
    { key: 'vitals', header: 'Observations', render: (row) => <span>{[row.pulseBpm != null ? `Pulse ${row.pulseBpm}` : null, row.systolicBp != null && row.diastolicBp != null ? `BP ${row.systolicBp}/${row.diastolicBp}` : null, row.spo2Percent != null ? `SpO₂ ${row.spo2Percent}%` : null].filter(Boolean).join(' · ') || '—'}</span> },
    { key: 'status', header: 'Status', render: (row) => <span>{row.status.replace('_', ' ')}</span> },
    { key: 'action', header: 'Action', render: (row) => <div className="emergency-row-actions">{row.status === 'waiting' ? <Button size="sm" variant="secondary" onClick={() => void updateStatus(row, 'in_care')} loading={saving}>Start care</Button> : row.status === 'in_care' ? <Button size="sm" variant="secondary" onClick={() => setDispositionTarget(row)}>Disposition</Button> : <span title={row.dispositionNote || ''}>Closed</span>}{row.status !== 'waiting' && canBill ? <Button size="sm" onClick={() => setBillTarget(row)}>ER bill</Button> : null}</div> },
  ], [saving, canBill]);
  const save = async (payload: CreateEmergencyCasePayload) => { setSaving(true); setError(''); setNotice(''); try { await emergencyApi.create(payload); setShowForm(false); setNotice('Emergency triage recorded.'); await load(); } catch (err) { setError(getErrorMessage(err, 'Unable to create emergency case')); } finally { setSaving(false); } };
  return <div className="emergency-page">{billTarget ? <EmergencyBillPanel emergency={billTarget} onClose={() => setBillTarget(null)} onDone={(message) => { setBillTarget(null); setNotice(message); }} /> : null}<h1 className="emergency-sr-only">Emergency</h1>{error && <Alert tone="error">{error}</Alert>}{notice && <Alert tone="success">{notice}</Alert>}<div className="emergency-summary"><span>Waiting: <strong>{cases.filter((row) => row.status === 'waiting').length}</strong></span><span>In care: <strong>{cases.filter((row) => row.status === 'in_care').length}</strong></span><span>Red in queue: <strong>{cases.filter((row) => row.triageCategory === 'red' && ['waiting', 'in_care'].includes(row.status)).length}</strong></span><Button onClick={() => setShowForm(true)}>New triage</Button></div><Table columns={columns} rows={cases} sortOptions={sortOptions} rowKey={(row) => row.id} loading={loading} searchText={(row) => `${row.caseNumber} ${patientName(row)} ${row.patient?.mrdNumber || ''} ${row.chiefComplaint} ${row.status}`} searchPlaceholder="Search emergency cases" emptyMessage="No emergency cases found." />{showForm && <TriageForm saving={saving} onClose={() => setShowForm(false)} onSubmit={(payload) => void save(payload)} />}{dispositionTarget && <DispositionForm row={dispositionTarget} saving={saving} error={error} onClose={() => setDispositionTarget(null)} onSubmit={(status, note, admit) => void updateStatus(dispositionTarget, status, note, admit)} />}</div>;
}

function TriageForm({ saving, onClose, onSubmit }: { saving: boolean; onClose: () => void; onSubmit: (payload: CreateEmergencyCasePayload) => void }) {
  const [query, setQuery] = useState(''); const [patientId, setPatientId] = useState(''); const [registering, setRegistering] = useState(false); const [results, setResults] = useState<Patient[]>([]); const [error, setError] = useState('');
  const [category, setCategory] = useState<TriageCategory>('yellow'); const [complaint, setComplaint] = useState('');
  const [pulse, setPulse] = useState(''); const [systolic, setSystolic] = useState(''); const [diastolic, setDiastolic] = useState(''); const [spo2, setSpo2] = useState('');
  useEffect(() => { if (query.trim().length < 2 || patientId) { setResults([]); return; } let active = true; const timer = window.setTimeout(() => { patientsApi.search({ q: query.trim() }).then((rows) => { if (active) setResults(rows.slice(0, 20)); }).catch((err) => { if (active) setError(getErrorMessage(err)); }); }, 250); return () => { active = false; window.clearTimeout(timer); }; }, [query, patientId]);
  const submit = (event: React.FormEvent<HTMLFormElement>) => { event.preventDefault(); if (!patientId) return; onSubmit({ patientId: Number(patientId), triageCategory: category, chiefComplaint: complaint, pulseBpm: pulse ? Number(pulse) : undefined, systolicBp: systolic ? Number(systolic) : undefined, diastolicBp: diastolic ? Number(diastolic) : undefined, spo2Percent: spo2 ? Number(spo2) : undefined }); };
  return <div className="emergency-backdrop" role="presentation" onClick={onClose}><section className="emergency-modal" role="dialog" aria-modal="true" aria-labelledby="triage-title" onClick={(event) => event.stopPropagation()}><div className="emergency-modal-header"><h2 id="triage-title">New emergency triage</h2><button type="button" onClick={onClose} aria-label="Close triage">×</button></div>{error && <Alert tone="error">{error}</Alert>}<form onSubmit={submit}><Input label="Search patient by name or UHID" value={query} onChange={(event) => { setQuery(event.target.value); setPatientId(''); }} placeholder="Type at least 2 characters" />{!patientId && !registering ? <button type="button" className="quick-register-link" onClick={() => setRegistering(true)}>+ New patient (not registered yet)</button> : null}{registering ? <QuickRegisterPatient onCancel={() => setRegistering(false)} onCreated={(patient) => { setRegistering(false); setResults([]); setPatientId(String(patient.id)); setQuery(`${patient.fullName} (${patient.mrdNumber})`); }} /> : null}{results.length > 0 && <Select label="Matching patients" value={patientId} onChange={(event) => { const selected = results.find((row) => String(row.id) === event.target.value); setPatientId(event.target.value); if (selected) setQuery(`${selected.fullName} (${selected.mrdNumber})`); }} options={[{ value: '', label: 'Select patient' }, ...results.map((row) => ({ value: row.id, label: `${row.fullName} · ${row.mrdNumber}` }))]} />}<Select label="Staff-assessed triage category" value={category} onChange={(event) => setCategory(event.target.value as TriageCategory)} options={[{ value: 'red', label: 'Red · immediate' }, { value: 'yellow', label: 'Yellow · soon' }, { value: 'green', label: 'Green · can wait' }]} /><label><span>Chief complaint *</span><textarea required minLength={2} maxLength={1000} rows={3} value={complaint} onChange={(event) => setComplaint(event.target.value)} /></label><div className="emergency-form-grid"><Input label="Pulse / min" type="number" min="20" max="250" hint={vitalHint(pulse, 60, 100, "/min")} value={pulse} onChange={(event) => setPulse(event.target.value)} /><Input label="Systolic BP" type="number" min="40" max="300" hint={vitalHint(systolic, 90, 120, " mmHg")} value={systolic} onChange={(event) => setSystolic(event.target.value)} /><Input label="Diastolic BP" type="number" min="20" max="200" hint={vitalHint(diastolic, 60, 80, " mmHg")} value={diastolic} onChange={(event) => setDiastolic(event.target.value)} /><Input label="SpO₂ %" type="number" min="0" max="100" hint={vitalHint(spo2, 95, 100, "%")} value={spo2} onChange={(event) => setSpo2(event.target.value)} /></div><div className="emergency-form-actions"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" loading={saving} disabled={!patientId}>Record triage</Button></div></form></section></div>;
}

function DispositionForm({ row, saving, error, onClose, onSubmit }: { row: EmergencyCase; saving: boolean; error: string; onClose: () => void; onSubmit: (status: 'admitted' | 'discharged', note: string, admit?: { bedId: number; doctorId: number | null; bedLabel: string }) => void }) {
  const [status, setStatus] = useState<'admitted' | 'discharged'>('discharged'); const [note, setNote] = useState('');
  // Admitted: choose a free bed (and the doctor who takes over) and the inpatient admission is made on save.
  const [beds, setBeds] = useState<Bed[] | null>(null); const [bedId, setBedId] = useState(''); const [doctors, setDoctors] = useState<ConsultantOption[]>([]); const [doctorId, setDoctorId] = useState('');
  useEffect(() => { if (status !== 'admitted' || beds) return; inpatientApi.listBeds().then((rows) => setBeds(rows.filter((b) => b.status === 'available'))).catch(() => setBeds([])); doctorsApi.consultants().then(setDoctors).catch(() => setDoctors([])); }, [status, beds]);
  const wards = [...new Set((beds ?? []).map((b) => b.wardName))];
  const bed = (beds ?? []).find((b) => String(b.id) === bedId);
  return <div className="emergency-backdrop" role="presentation" onClick={onClose}><section className="emergency-modal" role="dialog" aria-modal="true" aria-labelledby="disposition-title" onClick={(event) => event.stopPropagation()}><div className="emergency-modal-header"><h2 id="disposition-title">Disposition · {row.caseNumber}</h2><button type="button" onClick={onClose} aria-label="Close disposition">×</button></div>{error && <Alert tone="error">{error}</Alert>}<form onSubmit={(event) => { event.preventDefault(); if (status === 'admitted') { if (!bed) return; onSubmit(status, note, { bedId: bed.id, doctorId: doctorId ? Number(doctorId) : null, bedLabel: `${bed.wardName} · Bed ${bed.bedNumber}` }); } else onSubmit(status, note); }}><Select label="Outcome" value={status} onChange={(event) => setStatus(event.target.value as 'admitted' | 'discharged')} options={[{ value: 'discharged', label: 'Discharged from emergency' }, { value: 'admitted', label: 'Admitted to inpatient' }]} />{status === 'admitted' ? <div className="emergency-admit">
      <label className="ui-field"><span className="ui-field__label">Inpatient bed *</span><select className="ui-field__input" required value={bedId} onChange={(event) => setBedId(event.target.value)}><option value="">{beds === null ? 'Loading beds…' : beds.length ? 'Choose a free bed' : 'No free beds'}</option>{wards.map((ward) => <optgroup key={ward} label={ward}>{(beds ?? []).filter((b) => b.wardName === ward).map((b) => <option key={b.id} value={b.id}>Bed {b.bedNumber}</option>)}</optgroup>)}</select></label>
      <Select label="Attending doctor" value={doctorId} onChange={(event) => setDoctorId(event.target.value)} options={[{ value: '', label: 'Choose later' }, ...doctors.map((d) => ({ value: d.id, label: d.name }))]} />
      {beds && !beds.length ? <p className="emergency-admit__note">All beds are occupied. Free a bed (or add one under Inpatient &amp; Beds → Wards &amp; beds) to admit.</p> : <p className="emergency-admit__note">Saving admits the patient to this bed and closes the emergency case.</p>}
    </div> : null}<label><span>Disposition note *</span><textarea required minLength={1} maxLength={2000} rows={3} value={note} onChange={(event) => setNote(event.target.value)} /></label><div className="emergency-form-actions"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" loading={saving} disabled={status === 'admitted' && !bed}>{status === 'admitted' ? 'Admit & save' : 'Save disposition'}</Button></div></form></section></div>;
}

/** Adult normal range under a vital sign, with Low / High once a value outside it is typed. */
function vitalHint(value: string, low: number, high: number, unit: string) {
  const n = Number(value);
  const flag = value.trim() === '' || Number.isNaN(n) ? '' : n < low ? ' · LOW' : n > high ? ' · HIGH' : ' · normal';
  return `Normal ${low}–${high}${unit}${flag}`;
}

export default EmergencyPage;
