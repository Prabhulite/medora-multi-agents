import { useEffect, useMemo, useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Table, dateSorts, type TableColumn } from '../../components/ui/Table';
/** Newest planned surgery on top by default. */
const SURGERY_SORTS = dateSorts<SurgeryCase>((row) => row.plannedStart);
import { getErrorMessage } from '../../lib/api';
import { hasPermission } from '../../lib/permissions';
import { useAuth } from '../auth/AuthContext';
import { doctorsApi, type ConsultantOption } from '../doctors/doctors.api';
import { patientsApi } from '../patients/patients.api';
import type { Patient } from '../../types';
import { surgeryApi, type OperatingRoom, type ScheduleSurgeryPayload, type SurgeryAction, type SurgeryCase } from './surgery.api';
import { SurgeryBillPanel } from './SurgeryBillPanel';
import { SurgeryAdvancePanel } from './SurgeryAdvancePanel';
import './SurgeryPage.css';

const nameOf = (row: SurgeryCase) => [row.patient?.firstName, row.patient?.middleName, row.patient?.lastName].filter(Boolean).join(' ') || `Patient #${row.patientId}`;
const statusTone = (status: SurgeryCase['status']): 'info' | 'warning' | 'success' | 'neutral' => status === 'scheduled' ? 'info' : status === 'in_progress' ? 'warning' : status === 'completed' ? 'success' : 'neutral';

export function SurgeryPage() {
  const [rooms, setRooms] = useState<OperatingRoom[]>([]);
  const [doctors, setDoctors] = useState<ConsultantOption[]>([]);
  const [cases, setCases] = useState<SurgeryCase[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [showRooms, setShowRooms] = useState(false);
  const { user } = useAuth();
  const canManageRooms = hasPermission(user, 'surgery.update');
  const [actionTarget, setActionTarget] = useState<{ row: SurgeryCase; action: 'complete' | 'cancel' } | null>(null);
  // Bill a completed surgery: onto the inpatient bill if admitted, else a bill paid and printed now (billing staff only).
  const canBill = hasPermission(user, 'billing.create') || hasPermission(user, 'inpatient_billing.manage');
  const [billTarget, setBillTarget] = useState<SurgeryCase | null>(null);
  const [advanceTarget, setAdvanceTarget] = useState<SurgeryCase | null>(null);
  const [notesTarget, setNotesTarget] = useState<SurgeryCase | null>(null);
  const load = async () => { setLoading(true); setError(''); try { const [roomRows, doctorRows, caseRows] = await Promise.all([surgeryApi.rooms(), doctorsApi.consultants(), surgeryApi.cases()]); setRooms(roomRows); setDoctors(doctorRows.filter((row) => row.isActive)); setCases(caseRows); } catch (err) { setError(getErrorMessage(err, 'Unable to load theatre schedule')); } finally { setLoading(false); } };
  useEffect(() => { void load(); }, []);
  const perform = async (row: SurgeryCase, payload: SurgeryAction) => { setSaving(true); setError(''); setNotice(''); try { await surgeryApi.action(row.id, payload); setActionTarget(null); setNotice('Surgery case updated.'); await load(); if (payload.action === 'complete' && canBill) setBillTarget({ ...row, status: 'completed' }); } catch (err) { setError(getErrorMessage(err, 'Unable to update surgery case')); } finally { setSaving(false); } };
  const columns = useMemo<TableColumn<SurgeryCase>[]>(() => [
    { key: 'case', header: 'Case', render: (row) => <strong>{row.caseNumber}</strong> },
    { key: 'patient', header: 'Patient', render: (row) => <div><strong>{nameOf(row)}</strong><small>{row.patient?.mrdNumber}</small></div> },
    { key: 'procedure', header: 'Procedure', render: (row) => <span>{row.procedure}</span> },
    { key: 'schedule', header: 'Scheduled', render: (row) => <div><strong>{new Date(row.plannedStart).toLocaleString()}</strong><small>to {new Date(row.plannedEnd).toLocaleString()}</small></div> },
    { key: 'team', header: 'Room / surgeon', render: (row) => <div><strong>{row.room?.name}</strong><small>{row.surgeon?.name}</small></div> },
    { key: 'status', header: 'Status', render: (row) => <Badge tone={statusTone(row.status)}>{row.status.replace('_', ' ')}</Badge> },
    { key: 'action', header: 'Action', render: (row) => {
      const advanceBtn = canBill && (row.status === 'scheduled' || row.status === 'in_progress') ? <Button size="sm" variant="ghost" onClick={() => setAdvanceTarget(row)}>Take advance</Button> : null;
      const advanceTag = row.advancePaid ? <span className="surgery-tag is-info">Advance ₹{Number(row.advancePaid).toLocaleString('en-IN')}</span> : null;
      if (row.status === 'scheduled') return <div className="surgery-actions">{advanceTag}<Button size="sm" variant="secondary" loading={saving} onClick={() => void perform(row, { action: 'start' })}>Start</Button>{advanceBtn}<Button size="sm" variant="ghost" onClick={() => setActionTarget({ row, action: 'cancel' })}>Cancel</Button></div>;
      if (row.status === 'in_progress') return <div className="surgery-actions">{advanceTag}<Button size="sm" variant="secondary" onClick={() => setActionTarget({ row, action: 'complete' })}>Complete</Button>{advanceBtn}</div>;
      if (row.status === 'completed') return <div className="surgery-actions">{advanceTag}<Button size="sm" variant="ghost" onClick={() => setNotesTarget(row)}>OT notes</Button>{row.billed ? <span className="surgery-tag is-ok">Billed</span> : <span className="surgery-tag is-due">Not billed</span>}{canBill ? <Button size="sm" variant={row.billed ? 'secondary' : 'primary'} onClick={() => setBillTarget(row)}>Bill surgery</Button> : null}</div>;
      // Cancelled after an advance: the money is owed back (refund from Billing & Refunds).
      return <div className="surgery-actions">{row.advancePaid ? <span className="surgery-tag is-due" title="Refund from Billing & Refunds (day-care receipt) or Inpatient Billing (advance)">Refund due ₹{Number(row.advancePaid).toLocaleString('en-IN')}</span> : null}<span title={row.outcomeNote || row.cancelReason || ''}>Closed</span></div>;
    } },
  ], [saving, canBill]);
  const save = async (payload: ScheduleSurgeryPayload) => { setSaving(true); setError(''); setNotice(''); try { await surgeryApi.schedule(payload); setShowForm(false); setNotice('Surgery scheduled.'); await load(); } catch (err) { setError(getErrorMessage(err, 'Unable to schedule surgery')); } finally { setSaving(false); } };
  return <div className="surgery-page">{billTarget ? <SurgeryBillPanel surgery={billTarget} onClose={() => { setBillTarget(null); void load(); }} onDone={(message) => { setBillTarget(null); setNotice(message); void load(); }} /> : null}{notesTarget ? <OtNotesForm row={notesTarget} onClose={() => setNotesTarget(null)} onSaved={(message) => { setNotesTarget(null); setNotice(message); void load(); }} /> : null}{advanceTarget ? <SurgeryAdvancePanel surgery={advanceTarget} onClose={() => setAdvanceTarget(null)} onDone={(message) => { setAdvanceTarget(null); setNotice(message); void load(); }} /> : null}<h1 className="surgery-sr-only">Operating Theatre</h1>{error && <Alert tone="error">{error}</Alert>}{notice && <Alert tone="success">{notice}</Alert>}<div className="surgery-summary"><span>Scheduled <strong>{cases.filter((row) => row.status === 'scheduled').length}</strong></span><span>In progress <strong>{cases.filter((row) => row.status === 'in_progress').length}</strong></span><span>Rooms <strong>{rooms.length}</strong></span></div><Table toolbarRight={<>{canManageRooms ? <Button size="sm" variant="secondary" onClick={() => setShowRooms(true)}>Manage rooms</Button> : null}<Button size="sm" onClick={() => setShowForm(true)}>Schedule surgery</Button></>} columns={columns} rows={cases} sortOptions={SURGERY_SORTS} rowKey={(row) => row.id} loading={loading} searchText={(row) => `${row.caseNumber} ${nameOf(row)} ${row.patient?.mrdNumber || ''} ${row.procedure} ${row.room?.name} ${row.surgeon?.name}`} searchPlaceholder="Search cases" emptyMessage="No surgery cases scheduled." />{showRooms && <RoomsPanel onClose={() => setShowRooms(false)} onChanged={() => void surgeryApi.rooms().then(setRooms).catch(() => undefined)} />}{showForm && <ScheduleForm rooms={rooms} canManageRooms={canManageRooms} onManageRooms={() => { setShowForm(false); setShowRooms(true); }} doctors={doctors} saving={saving} error={error} onClose={() => setShowForm(false)} onSubmit={(payload) => void save(payload)} />}{actionTarget && <ActionForm target={actionTarget} saving={saving} error={error} onClose={() => setActionTarget(null)} onSubmit={(payload) => void perform(actionTarget.row, payload)} />}</div>;
}

function ScheduleForm({ rooms, doctors, saving, error, onClose, onSubmit , canManageRooms, onManageRooms }: { rooms: OperatingRoom[]; doctors: ConsultantOption[]; saving: boolean; error: string; onClose: () => void; onSubmit: (payload: ScheduleSurgeryPayload) => void ; canManageRooms: boolean; onManageRooms: () => void }) {
  const [query, setQuery] = useState(''); const [patientId, setPatientId] = useState(''); const [matches, setMatches] = useState<Patient[]>([]);
  const [surgeonId, setSurgeonId] = useState(''); const [roomId, setRoomId] = useState(''); const [procedure, setProcedure] = useState(''); const [start, setStart] = useState(''); const [end, setEnd] = useState('');
  useEffect(() => { if (query.trim().length < 2 || patientId) { setMatches([]); return; } let active = true; const timer = window.setTimeout(() => { patientsApi.search({ q: query.trim() }).then((rows) => { if (active) setMatches(rows.slice(0, 20)); }); }, 250); return () => { active = false; window.clearTimeout(timer); }; }, [query, patientId]);
  const submit = (event: React.FormEvent<HTMLFormElement>) => { event.preventDefault(); if (!patientId || !surgeonId || !roomId || !start || !end || new Date(end) <= new Date(start)) return; onSubmit({ patientId: Number(patientId), surgeonId: Number(surgeonId), roomId: Number(roomId), procedure, plannedStart: new Date(start).toISOString(), plannedEnd: new Date(end).toISOString() }); };
  return <div className="surgery-backdrop" role="presentation" onClick={onClose}><section className="surgery-modal" role="dialog" aria-modal="true" aria-labelledby="surgery-schedule-title" onClick={(event) => event.stopPropagation()}><div className="surgery-modal-header"><h2 id="surgery-schedule-title">Schedule surgery</h2><button type="button" onClick={onClose} aria-label="Close schedule">×</button></div>{error && <Alert tone="error">{error}</Alert>}<form onSubmit={submit}><Input label="Search patient by name or UHID" value={query} onChange={(event) => { setQuery(event.target.value); setPatientId(''); }} />{matches.length > 0 && <Select label="Matching patients" value={patientId} onChange={(event) => { const selected = matches.find((row) => String(row.id) === event.target.value); setPatientId(event.target.value); if (selected) setQuery(`${selected.fullName} (${selected.mrdNumber})`); }} options={[{ value: '', label: 'Select patient' }, ...matches.map((row) => ({ value: row.id, label: `${row.fullName} · ${row.mrdNumber}` }))]} />}<div className="surgery-form-grid"><Select label="Surgeon" required value={surgeonId} onChange={(event) => setSurgeonId(event.target.value)} options={[{ value: '', label: 'Select surgeon' }, ...doctors.map((row) => ({ value: row.id, label: row.name }))]} /><Select label="Operating room" required value={roomId} onChange={(event) => setRoomId(event.target.value)} options={[{ value: '', label: 'Select room' }, ...rooms.map((row) => ({ value: row.id, label: `${row.name} (${row.code})` }))]} /><Input label="Planned start" type="datetime-local" required value={start} onChange={(event) => setStart(event.target.value)} /><Input label="Planned end" type="datetime-local" required min={start || undefined} value={end} onChange={(event) => setEnd(event.target.value)} /></div><Input label="Procedure" required minLength={3} maxLength={255} value={procedure} onChange={(event) => setProcedure(event.target.value)} />{rooms.length === 0 ? <p className="surgery-hint">No operating rooms yet. {canManageRooms ? <button type="button" className="surgery-link" onClick={onManageRooms}>Add a room</button> : 'Ask an administrator to add one.'}</p> : null}<div className="surgery-form-actions"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" loading={saving} disabled={!patientId || !surgeonId || !roomId}>Schedule</Button></div></form></section></div>;
}

const ANAESTHESIA = ['General anaesthesia', 'Spinal anaesthesia', 'Epidural anaesthesia', 'Regional / nerve block', 'Local anaesthesia', 'Sedation', 'None'];

/** OT record fields: anaesthesia, operative notes, implants (used when completing and in "OT notes"). */
function OtFields({ value, onChange }: { value: { anaesthesiaType: string; operativeNotes: string; implants: string }; onChange: (v: { anaesthesiaType: string; operativeNotes: string; implants: string }) => void }) {
  return <>
    <label><span>Anaesthesia</span><input list="ot-anaesthesia" maxLength={60} value={value.anaesthesiaType} placeholder="Choose or type" onChange={(e) => onChange({ ...value, anaesthesiaType: e.target.value })} /></label>
    <datalist id="ot-anaesthesia">{ANAESTHESIA.map((a) => <option key={a} value={a} />)}</datalist>
    <label><span>Operative notes</span><textarea maxLength={20000} rows={5} value={value.operativeNotes} placeholder="Findings, procedure done, closure, blood loss, specimens sent…" onChange={(e) => onChange({ ...value, operativeNotes: e.target.value })} /></label>
    <label><span>Implants used</span><textarea maxLength={5000} rows={2} value={value.implants} placeholder="Implant / prosthesis, size, make, lot or serial no. (leave empty if none)" onChange={(e) => onChange({ ...value, implants: e.target.value })} /></label>
  </>;
}

function ActionForm({ target, saving, error, onClose, onSubmit }: { target: { row: SurgeryCase; action: 'complete' | 'cancel' }; saving: boolean; error: string; onClose: () => void; onSubmit: (payload: SurgeryAction) => void }) {
  const [note, setNote] = useState('');
  const [ot, setOt] = useState({ anaesthesiaType: '', operativeNotes: '', implants: '' });
  const complete = target.action === 'complete';
  return <div className="surgery-backdrop" role="presentation" onClick={onClose}><section className="surgery-modal" role="dialog" aria-modal="true" aria-labelledby="surgery-action-title" onClick={(event) => event.stopPropagation()}><div className="surgery-modal-header"><h2 id="surgery-action-title">{complete ? 'Complete' : 'Cancel'} {target.row.caseNumber}</h2><button type="button" onClick={onClose} aria-label="Close case action">×</button></div>{error && <Alert tone="error">{error}</Alert>}<form onSubmit={(event) => { event.preventDefault(); onSubmit(complete ? { action: 'complete', outcomeNote: note, anaesthesiaType: ot.anaesthesiaType.trim() || null, operativeNotes: ot.operativeNotes.trim() || null, implants: ot.implants.trim() || null } : { action: 'cancel', reason: note }); }}><label><span>{complete ? 'Outcome note' : 'Cancellation reason'} *</span><textarea required minLength={3} maxLength={complete ? 10000 : 1000} rows={complete ? 2 : 4} value={note} placeholder={complete ? 'e.g. Uneventful, patient stable, shifted to ward' : ''} onChange={(event) => setNote(event.target.value)} /></label>{complete ? <OtFields value={ot} onChange={setOt} /> : null}<div className="surgery-form-actions"><Button type="button" variant="back" onClick={onClose}>Back</Button><Button type="submit" loading={saving}>{complete ? 'Complete case' : 'Cancel case'}</Button></div></form></section></div>;
}

/** View / edit the OT record of a completed surgery. */
function OtNotesForm({ row, onClose, onSaved }: { row: SurgeryCase; onClose: () => void; onSaved: (message: string) => void }) {
  const [note, setNote] = useState(row.outcomeNote ?? '');
  const [ot, setOt] = useState({ anaesthesiaType: row.anaesthesiaType ?? '', operativeNotes: row.operativeNotes ?? '', implants: row.implants ?? '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    if (note.trim().length < 3) { setError('Write the outcome note'); return; }
    setBusy(true); setError('');
    try { await surgeryApi.updateNotes(row.id, { outcomeNote: note.trim(), anaesthesiaType: ot.anaesthesiaType.trim() || null, operativeNotes: ot.operativeNotes.trim() || null, implants: ot.implants.trim() || null }); onSaved(`OT notes saved for ${row.caseNumber}.`); }
    catch (err) { setError(getErrorMessage(err, 'Unable to save the OT notes')); setBusy(false); }
  };
  return <div className="surgery-backdrop" role="presentation" onClick={onClose}><section className="surgery-modal" role="dialog" aria-modal="true" aria-labelledby="ot-notes-title" onClick={(event) => event.stopPropagation()}><div className="surgery-modal-header"><h2 id="ot-notes-title">OT notes · {row.caseNumber}</h2><button type="button" onClick={onClose} aria-label="Close OT notes">×</button></div>{error && <Alert tone="error">{error}</Alert>}<form onSubmit={(event) => { event.preventDefault(); void save(); }}><p className="surgery-ot-sub">{row.procedure} · {row.surgeon?.name}</p><label><span>Outcome note *</span><textarea required minLength={3} maxLength={10000} rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></label><OtFields value={ot} onChange={setOt} /><div className="surgery-form-actions"><Button type="button" variant="back" onClick={onClose}>Back</Button><Button type="submit" loading={busy}>Save OT notes</Button></div></form></section></div>;
}

export default SurgeryPage;

/** Add operating rooms, rename them, or switch one off (rooms are kept because past cases refer to them). */
function RoomsPanel({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [rooms, setRooms] = useState<OperatingRoom[] | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: number; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const refresh = async () => { setRooms(await surgeryApi.allRooms()); onChanged(); };
  useEffect(() => { void surgeryApi.allRooms().then(setRooms).catch((err) => { setRooms([]); setError(getErrorMessage(err, 'Unable to load rooms')); }); }, []);
  const run = async (task: () => Promise<unknown>, failMessage: string) => { setBusy(true); setError(''); try { await task(); await refresh(); return true; } catch (err) { setError(getErrorMessage(err, failMessage)); return false; } finally { setBusy(false); } };
  const add = async (event: React.FormEvent) => { event.preventDefault(); if (await run(() => surgeryApi.addRoom({ code: code.trim(), name: name.trim() }), 'Unable to add the room')) { setCode(''); setName(''); } };
  return <div className="surgery-backdrop" role="presentation" onClick={onClose}><section className="surgery-modal" role="dialog" aria-modal="true" aria-labelledby="surgery-rooms-title" onClick={(event) => event.stopPropagation()}>
    <div className="surgery-modal-header"><h2 id="surgery-rooms-title">Operating rooms</h2><button type="button" onClick={onClose} aria-label="Close rooms">×</button></div>
    {error && <Alert tone="error">{error}</Alert>}
    <form className="surgery-rooms-add" onSubmit={(event) => void add(event)}>
      <Input label="Room code" required maxLength={40} value={code} onChange={(event) => setCode(event.target.value)} placeholder="OT-1" />
      <Input label="Room name" required minLength={2} maxLength={120} value={name} onChange={(event) => setName(event.target.value)} placeholder="Main Theatre" />
      <Button type="submit" loading={busy} disabled={!code.trim() || name.trim().length < 2}>Add room</Button>
    </form>
    {rooms === null ? <p>Loading…</p> : rooms.length === 0 ? <p className="surgery-hint">No rooms yet. Add your first operating room above (for example OT-1 · Main Theatre, OT-2 · Minor OT).</p> : <ul className="surgery-rooms-list">{rooms.map((room) => <li key={room.id} className={room.isActive ? '' : 'is-off'}>
      <span className="surgery-rooms-code">{room.code}</span>
      {editing?.id === room.id
        ? <input aria-label="Room name" value={editing.name} maxLength={120} onChange={(event) => setEditing({ id: room.id, name: event.target.value })} autoFocus />
        : <strong>{room.name}{room.isActive ? null : <small> · not in use</small>}</strong>}
      <span className="surgery-actions">
        {editing?.id === room.id
          ? <><Button size="sm" loading={busy} disabled={editing.name.trim().length < 2} onClick={() => void run(() => surgeryApi.updateRoom(room.id, { name: editing.name.trim() }), 'Unable to rename the room').then((done) => { if (done) setEditing(null); })}>Save</Button><Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button></>
          : <><Button size="sm" variant="secondary" onClick={() => setEditing({ id: room.id, name: room.name })}>Rename</Button><Button size="sm" variant="ghost" loading={busy} onClick={() => void run(() => surgeryApi.updateRoom(room.id, { isActive: !room.isActive }), 'Unable to update the room')}>{room.isActive ? 'Stop using' : 'Use again'}</Button></>}
      </span>
    </li>)}</ul>}
  </section></div>;
}
