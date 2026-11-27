import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { PrintDocument } from '../../components/print/PrintDocument';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { PageLoader } from '../../components/ui/Loader';
import { getErrorMessage, PORTAL } from '../../lib/api';
import { useAuth } from '../auth/AuthContext';
import { doctorsApi, type ConsultantOption } from '../doctors/doctors.api';
import { opConsultApi, type DoctorQueue, type QueueState, type RxDetail } from './opConsult.api';
import { PrescriptionSheet } from './PrescriptionSheet';
import { useQueueLive } from './useQueueLive';
import { vitalsSummary } from './VitalsFields';
import './OpConsult.css';
import { useNewDay } from '../../hooks/useNewDay';

const STATE_LABEL: Record<QueueState, string> = { waiting: 'Waiting', with_doctor: 'With doctor', seen: 'Seen', checked_out: 'Checked out', cancelled: 'Cancelled' };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** The doctor's OP list for the day: who is waiting, with reception's complaint and vitals, one tap to consult. */
export function DoctorQueuePage({ basePath = '' }: { basePath?: string }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { user } = useAuth();
  // Reception and admins choose whose queue to see. On the doctor portal a doctor only ever sees their own patients.
  const canPickDoctor = PORTAL !== 'doctor' || Boolean(user?.isSuperAdmin);
  const doctorId = canPickDoctor && params.get('doctorId') ? Number(params.get('doctorId')) : undefined;
  const [date, setDate] = useState(today());
  // At midnight a queue showing "today" moves to the new day by itself (an older day picked on purpose stays).
  useNewDay((newDay, previousDay) => { setDate((current) => (current === previousDay ? newDay : current)); });
  const [queue, setQueue] = useState<DoctorQueue | null>(null);
  const [needsDoctor, setNeedsDoctor] = useState(false);
  const [doctors, setDoctors] = useState<ConsultantOption[]>([]);
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const [error, setError] = useState('');
  const [printing, setPrinting] = useState<RxDetail | null>(null);

  const load = useCallback(async (quiet = false) => {
    try {
      const data = await opConsultApi.doctorQueue({ date, doctorId });
      if (data.needsDoctor || !data.doctor) { setNeedsDoctor(true); setQueue(null); }
      else { setQueue(data); setNeedsDoctor(false); }
      setError('');
    } catch (err) {
      if (!quiet) setError(getErrorMessage(err, 'Unable to load the patient queue'));
    }
  }, [date, doctorId]);

  useEffect(() => { void load(); }, [load]);
  // New check-ins appear instantly (live stream); the 15 s poll below is only a fallback.
  useQueueLive(() => { void load(true); });
  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(true); }, 15_000);
    return () => window.clearInterval(timer);
  }, [load]);
  useEffect(() => { if (canPickDoctor && (needsDoctor || doctorId)) void doctorsApi.consultants().then((rows) => setDoctors(rows.filter((d) => d.isActive))).catch(() => undefined); }, [canPickDoctor, needsDoctor, doctorId]);
  useEffect(() => {
    if (!printing) return;
    const timer = window.setTimeout(() => { window.print(); void opConsultApi.markPrinted(printing.id).catch(() => undefined); }, 150);
    return () => window.clearTimeout(timer);
  }, [printing]);

  const suffix = doctorId ? `?doctorId=${doctorId}` : '';
  const open = (visitId: number) => navigate(`${basePath}/consult/${visitId}${suffix}`);
  /** The doctor starts the consultation from the tablet; reception no longer does. */
  const start = async (visitId: number) => {
    try { await opConsultApi.startConsultation(visitId); } catch { /* already started elsewhere: just open it */ }
    open(visitId);
  };
  const pickDoctor = (id: string) => { const next = new URLSearchParams(params); if (id) next.set('doctorId', id); else next.delete('doctorId'); setParams(next); };
  const doctorPicker = <label className="op-queue__doctor">Doctor <select value={doctorId ?? ''} onChange={(e) => pickDoctor(e.target.value)}><option value="">Select doctor</option>{doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>;

  if (needsDoctor && !canPickDoctor) return <div className="op-queue"><div className="op-panel"><h2>Your login is not linked to your doctor profile yet</h2><p className="op-muted">Until it is linked, no patients can be shown here. Ask the administrator to link it once:</p><ol className="op-muted"><li>Admin portal → <strong>Clinic → Doctor Master</strong> → open your name → <strong>Edit</strong></li><li>Click <strong>Staff account link</strong></li><li>Search and choose the login <strong>{user?.username}</strong>, type the doctor code and a reason → <strong>Link account</strong></li></ol><p className="op-muted">Then sign out and sign in again here.</p></div></div>;
  if (needsDoctor) return <div className="op-queue"><div className="op-panel"><h2>Patient queue</h2><p className="op-muted">Your account is not linked to a doctor. Choose a doctor to see their OP queue.</p>{doctorPicker}</div></div>;
  if (!queue && !error) return <PageLoader label="Loading patient queue…" />;

  const rows = (queue?.rows ?? []).filter((row) => filter === 'all' || row.queueState === 'waiting' || row.queueState === 'with_doctor');
  const nextWaiting = queue?.rows.find((row) => row.queueState === 'waiting');
  const isToday = date === today();

  return <div className="op-queue">
    <div className="op-queue__head">
      <div>
        <h2>{queue?.doctor ? `${queue.doctor.name}${queue.doctor.qualification ? `, ${queue.doctor.qualification}` : ''}` : 'Patient queue'}</h2>
        <p className="op-muted">{isToday ? 'Today' : date} · updates live</p>
      </div>
      <div className="op-queue__stats">
        <span><strong>{queue?.summary.waiting ?? 0}</strong> waiting</span>
        <span><strong>{queue?.summary.withDoctor ?? 0}</strong> with doctor</span>
        <span><strong>{queue?.summary.seen ?? 0}</strong> seen</span>
        <span><strong>{queue?.summary.total ?? 0}</strong> total</span>
      </div>
      <div className="op-queue__tools">
        {canPickDoctor && doctorId ? doctorPicker : null}
        <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value || today())} aria-label="Queue date" />
        <div className="op-toggle" role="group" aria-label="Show">
          <button type="button" className={filter === 'open' ? 'is-on' : ''} onClick={() => setFilter('open')}>To see</button>
          <button type="button" className={filter === 'all' ? 'is-on' : ''} onClick={() => setFilter('all')}>All</button>
        </div>
        {nextWaiting && isToday ? <Button size="lg" onClick={() => void start(nextWaiting.id)}>Start next · Token {nextWaiting.tokenNumber}</Button> : null}
      </div>
    </div>
    {error ? <Alert tone="error">{error}</Alert> : null}

    {rows.length === 0 ? <div className="op-panel op-empty">{filter === 'open' ? 'No patients waiting. New check-ins from reception appear here automatically.' : 'No OP patients for this day.'}</div> : null}
    <ul className="op-queue__list">
      {rows.map((row) => <li key={row.id} className={`op-queue__row op-queue__row--${row.queueState}`}>
        <span className="op-token">{row.tokenNumber ?? '—'}</span>
        <div className="op-queue__patient">
          <strong>{row.patientName}</strong>
          <span>UHID {row.patientMrdNumber} · {[row.patientAgeYears === null ? null : `${row.patientAgeYears} yrs`, row.patientGender].filter(Boolean).join(' · ')}</span>
          {row.vitals.chiefComplaint ? <span className="op-queue__complaint">{row.vitals.chiefComplaint}</span> : <span className="op-muted">{row.purposeOfVisit || ''}</span>}
          {vitalsSummary(row.vitals) ? <span className="op-queue__vitals">{vitalsSummary(row.vitals)}</span> : <span className="op-muted">Vitals not recorded</span>}
        </div>
        <span className={`op-state op-state--${row.queueState}`}>{STATE_LABEL[row.queueState]}</span>
        <div className="op-queue__actions">
          {row.queueState === 'waiting' || row.queueState === 'with_doctor'
            ? <Button size="lg" onClick={() => (row.queueState === 'waiting' ? void start(row.id) : open(row.id))}>{row.queueState === 'waiting' ? 'Start consultation' : 'Continue'}</Button>
            : <Button size="lg" variant="secondary" onClick={() => open(row.id)}>View</Button>}
          {row.prescriptions?.length ? <Button size="lg" variant="ghost" onClick={() => void opConsultApi.rx(row.prescriptions![row.prescriptions!.length - 1].id).then(setPrinting).catch((err) => setError(getErrorMessage(err, 'Unable to load prescription')))}>Print Prescription</Button> : null}
        </div>
      </li>)}
    </ul>
    {printing ? <PrintDocument><PrescriptionSheet rx={printing} /></PrintDocument> : null}
  </div>;
}

export default DoctorQueuePage;
