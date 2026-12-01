import { printThen } from '../../components/print/PrintDocument';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { PageHeader } from '../../components/ui/PageHeader';
import { PatientSearchField } from '../../components/ui/PatientSearchField';
import { getErrorMessage } from '../../lib/api';
import { hasPermission } from '../../lib/permissions';
import { useAuth } from '../auth/AuthContext';
import {
  channellingApi, hhmm, inr, label, PAYMENT_METHODS, todayIso,
  type BookingDetail, type BookingStatus, type ChannelBooking, type ChannelDoctor, type ChannelSession, type DailySummary, type SessionDetail, type SessionStatus,
} from './channelling.api';
import './Channelling.css';

type Tab = 'sessions' | 'book' | 'board' | 'summary' | 'search';
type Dialog =
  | { type: 'cancelBooking' | 'refund' | 'transfer' | 'settle'; booking: ChannelBooking }
  | { type: 'cancelSession'; session: ChannelSession }
  | null;
type PrintMode = 'slip' | 'list' | 'summary' | null;

const sessionTone = (s: SessionStatus) => (s === 'open' ? 'success' : s === 'scheduled' ? 'info' : s === 'cancelled' ? 'danger' : 'neutral');
const bookingTone = (s: BookingStatus) => (s === 'consulted' ? 'success' : s === 'arrived' ? 'info' : s === 'absent' ? 'warning' : s === 'booked' ? 'neutral' : 'danger');
const blankSession = { doctorId: '', sessionDate: todayIso(), startTime: '09:00', endTime: '', room: '', maxPatients: '20', doctorFee: '', hospitalFee: '', notes: '' };
const blankBooking = { source: 'walk_in', agentName: '', agentRef: '', paymentStatus: 'paid', paymentMethod: 'cash', notes: '' };

export function ChannellingPage() {
  const { user } = useAuth();
  const canManage = hasPermission(user, 'channelling.manage');
  const canBook = hasPermission(user, 'channelling.book');
  const [tab, setTab] = useState<Tab>('sessions');
  const [doctors, setDoctors] = useState<ChannelDoctor[]>([]);
  const [sessions, setSessions] = useState<ChannelSession[]>([]);
  const [filters, setFilters] = useState({ from: todayIso(), to: '', doctorId: '', status: '', search: '' });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sessionForm, setSessionForm] = useState(blankSession);
  const [showSessionForm, setShowSessionForm] = useState(false);
  const [boardId, setBoardId] = useState<number | null>(null);
  const [board, setBoard] = useState<SessionDetail | null>(null);
  const [bookSessionId, setBookSessionId] = useState('');
  const [patient, setPatient] = useState<{ id: number; label: string } | null>(null);
  const [bookingForm, setBookingForm] = useState(blankBooking);
  const [slip, setSlip] = useState<BookingDetail | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [dialogForm, setDialogForm] = useState({ reason: '', refundAmount: '0', refundMethod: 'cash', targetSessionId: '', paymentMethod: 'cash' });
  const [transferTargets, setTransferTargets] = useState<ChannelSession[]>([]);
  const [summaryDate, setSummaryDate] = useState(todayIso());
  const [summary, setSummary] = useState<DailySummary | null>(null);
  const [searchFilters, setSearchFilters] = useState({ search: '', status: '', refundDue: '', from: '', to: '' });
  const [searchResults, setSearchResults] = useState<ChannelBooking[] | null>(null);
  const [printMode, setPrintMode] = useState<PrintMode>(null);

  const fail = (e: unknown, fallback: string) => setError(getErrorMessage(e, fallback));
  const loadSessions = useCallback(async () => {
    setSessions(await channellingApi.sessions({ from: filters.from, to: filters.to, doctorId: filters.doctorId, status: filters.status, search: filters.search }));
  }, [filters]);
  const loadBoard = useCallback(async (id: number) => setBoard(await channellingApi.session(id)), []);

  useEffect(() => { void channellingApi.doctors().then(setDoctors).catch((e) => fail(e, 'Unable to load doctors')); }, []);
  useEffect(() => { setLoading(true); void loadSessions().catch((e) => fail(e, 'Unable to load sessions')).finally(() => setLoading(false)); }, [loadSessions]);
  useEffect(() => { if (boardId) void loadBoard(boardId).catch((e) => fail(e, 'Unable to load session')); else setBoard(null); }, [boardId, loadBoard]);
  useEffect(() => {
    if (!printMode) return;
    const t = window.setTimeout(() => { printThen(() => setPrintMode(null)); }, 50);
    return () => window.clearTimeout(t);
  }, [printMode]);

  const bookable = useMemo(() => sessions.filter((s) => (s.status === 'scheduled' || s.status === 'open') && s.availableCount > 0), [sessions]);
  const run = async (fn: () => Promise<void>, fallback: string) => {
    setBusy(true); setError(''); setNotice('');
    try { await fn(); } catch (e) { fail(e, fallback); } finally { setBusy(false); }
  };
  const refreshAll = async () => { await loadSessions(); if (boardId) await loadBoard(boardId); };

  const createSession = (e: FormEvent) => { e.preventDefault(); void run(async () => {
    const created = await channellingApi.createSession({ doctorId: Number(sessionForm.doctorId), sessionDate: sessionForm.sessionDate, startTime: sessionForm.startTime, endTime: sessionForm.endTime || null, room: sessionForm.room || null, maxPatients: Number(sessionForm.maxPatients), doctorFee: Number(sessionForm.doctorFee || 0), hospitalFee: Number(sessionForm.hospitalFee || 0), notes: sessionForm.notes || null });
    setNotice(`Session ${created.sessionCode} scheduled.`); setSessionForm(blankSession); setShowSessionForm(false); await loadSessions();
  }, 'Unable to schedule session'); };
  const setStatus = (s: ChannelSession, status: 'open' | 'closed' | 'scheduled') => void run(async () => { await channellingApi.setSessionStatus(s.id, status); setNotice(`Session ${s.sessionCode} is now ${status}.`); await refreshAll(); }, 'Unable to change session status');

  const book = (e: FormEvent) => { e.preventDefault(); if (!patient) { setError('Select a patient.'); return; } void run(async () => {
    const created = await channellingApi.createBooking({ sessionId: Number(bookSessionId), patientId: patient.id, source: bookingForm.source, agentName: bookingForm.agentName || null, agentRef: bookingForm.agentRef || null, paymentStatus: bookingForm.paymentStatus, paymentMethod: bookingForm.paymentStatus === 'paid' ? bookingForm.paymentMethod : null, notes: bookingForm.notes || null });
    setSlip(created); setNotice(`Booked number ${created.bookingNumber} (${created.bookingRef}).`); setPatient(null); setBookingForm(blankBooking); await refreshAll();
  }, 'Unable to create booking'); };
  const mark = (b: ChannelBooking, status: 'arrived' | 'absent' | 'consulted') => void run(async () => { await channellingApi.markBooking(b.id, status); await refreshAll(); }, 'Unable to update booking');
  const showSlip = (b: ChannelBooking) => void run(async () => { setSlip(await channellingApi.booking(b.id)); }, 'Unable to load booking');

  const openDialog = (d: NonNullable<Dialog>) => {
    setDialog(d);
    setDialogForm({ reason: '', refundAmount: d.type === 'cancelBooking' && d.booking.paymentStatus === 'paid' ? String(d.booking.totalFee) : d.type === 'refund' ? String(d.booking.totalFee) : '0', refundMethod: 'cash', targetSessionId: '', paymentMethod: 'cash' });
    if (d.type === 'transfer') void channellingApi.sessions({ doctorId: d.booking.session?.doctorId, from: todayIso() }).then((rows) => setTransferTargets(rows.filter((s) => s.id !== d.booking.sessionId && (s.status === 'scheduled' || s.status === 'open') && s.availableCount > 0))).catch((e) => fail(e, 'Unable to load sessions'));
  };
  const confirmDialog = () => { if (!dialog) return; const d = dialog; void run(async () => {
    if (d.type === 'cancelSession') { const res = await channellingApi.cancelSession(d.session.id, dialogForm.reason); setNotice(`Session cancelled; ${res.cancelledBookings} booking(s) cancelled and flagged for refund where paid.`); }
    if (d.type === 'cancelBooking') { const amt = Number(dialogForm.refundAmount || 0); await channellingApi.cancelBooking(d.booking.id, { reason: dialogForm.reason, refundAmount: amt, refundMethod: amt > 0 ? dialogForm.refundMethod : null }); setNotice(`Booking ${d.booking.bookingRef} ${amt > 0 ? 'refunded' : 'cancelled'}.`); }
    if (d.type === 'refund') { await channellingApi.refundBooking(d.booking.id, { refundAmount: Number(dialogForm.refundAmount), refundMethod: dialogForm.refundMethod }); setNotice(`Refund recorded for ${d.booking.bookingRef}.`); }
    if (d.type === 'settle') { await channellingApi.settleBooking(d.booking.id, dialogForm.paymentMethod); setNotice(`Payment recorded for ${d.booking.bookingRef}.`); }
    if (d.type === 'transfer') { const moved = await channellingApi.transferBooking(d.booking.id, { targetSessionId: Number(dialogForm.targetSessionId), reason: dialogForm.reason || null }); setNotice(`Transferred to ${moved.session?.sessionCode} as number ${moved.bookingNumber}.`); setSlip(moved); }
    setDialog(null); await refreshAll(); if (searchResults) await runSearch();
  }, 'Action failed'); };

  const loadSummary = () => void run(async () => { setSummary(await channellingApi.dailySummary({ date: summaryDate })); }, 'Unable to load summary');
  const runSearch = async () => setSearchResults(await channellingApi.bookings(searchFilters));
  const dialogValid = !dialog ? false : dialog.type === 'cancelSession' || dialog.type === 'cancelBooking' ? dialogForm.reason.trim().length >= 3 : dialog.type === 'transfer' ? !!dialogForm.targetSessionId : dialog.type === 'refund' ? Number(dialogForm.refundAmount) > 0 : true;

  const bookingActions = (b: ChannelBooking) => {
    if (!canBook) return null;
    const live = b.session?.status !== 'cancelled';
    return <div className="chn-actions">
      {live && (b.status === 'booked' || b.status === 'absent') && <Button size="sm" variant="secondary" disabled={busy} onClick={() => mark(b, 'arrived')}>Arrived</Button>}
      {live && (b.status === 'booked' || b.status === 'arrived') && <Button size="sm" variant="secondary" disabled={busy} onClick={() => mark(b, 'consulted')}>Consulted</Button>}
      {live && (b.status === 'booked' || b.status === 'arrived') && <Button size="sm" variant="ghost" disabled={busy} onClick={() => mark(b, 'absent')}>Absent</Button>}
      {b.paymentStatus !== 'paid' && ['booked', 'arrived', 'absent', 'consulted'].includes(b.status) && <Button size="sm" variant="ghost" onClick={() => openDialog({ type: 'settle', booking: b })}>Settle</Button>}
      {(b.status === 'booked' || b.status === 'absent') && <Button size="sm" variant="ghost" onClick={() => openDialog({ type: 'transfer', booking: b })}>Transfer</Button>}
      {['booked', 'arrived', 'absent'].includes(b.status) && <Button size="sm" variant="danger" onClick={() => openDialog({ type: 'cancelBooking', booking: b })}>Cancel</Button>}
      {b.refundDue && <Button size="sm" variant="danger" onClick={() => openDialog({ type: 'refund', booking: b })}>Refund</Button>}
      <Button size="sm" variant="ghost" onClick={() => showSlip(b)}>Slip</Button>
    </div>;
  };
  const bookingRow = (b: ChannelBooking, withSession = false) => <tr key={b.id} className={b.status === 'cancelled' || b.status === 'refunded' ? 'chn-muted' : ''}>
    <td className="chn-num">{b.bookingNumber}</td>
    {withSession && <td>{b.session ? `${b.session.sessionDate} ${hhmm(b.session.startTime)} · ${b.session.doctorName ?? ''}` : '—'}</td>}
    <td>{b.patientName ?? `#${b.patientId}`}<small>{b.patientMrd} · {b.bookingRef}</small></td>
    <td>{label(b.source)}{b.agentName && <small>{b.agentName}{b.agentRef ? ` / ${b.agentRef}` : ''}</small>}</td>
    <td>{inr.format(b.totalFee)}<small>{label(b.paymentStatus)}{b.paymentMethod ? ` · ${label(b.paymentMethod)}` : ''}</small></td>
    <td><Badge tone={bookingTone(b.status)}>{label(b.status)}</Badge>{b.refundDue && <small className="chn-warn">Refund due</small>}{b.refundAmount > 0 && <small>Refunded {inr.format(b.refundAmount)}</small>}</td>
    <td className="chn-noprint">{bookingActions(b)}</td>
  </tr>;

  const summaryRow = (name: string, f: DailySummary['totals'], key: string | number, bold = false) => <tr key={key} className={bold ? 'chn-total' : ''}><td>{name}</td><td>{f.bookings}</td><td>{f.consulted}</td><td>{f.absent}</td><td>{f.cancelled}</td><td>{inr.format(f.collected)}</td><td>{inr.format(f.refunded)}</td><td>{inr.format(f.net)}</td><td>{inr.format(f.doctorShare)}</td><td>{inr.format(f.hospitalShare)}</td><td>{inr.format(f.outstanding)}</td></tr>;

  return <div className="chn-page">
    <div className="chn-screen">
      <PageHeader title="Channelling" subtitle="Doctor channelling sessions, numbered bookings and the session board." actions={canManage ? <Button onClick={() => { setTab('sessions'); setShowSessionForm(true); }}>Schedule session</Button> : undefined} />
      {error && <Alert tone="error">{error}</Alert>}{notice && <Alert tone="success">{notice}</Alert>}
      <div className="chn-tabs" role="tablist">
        {([['sessions', 'Sessions'], ['book', 'New booking'], ['board', 'Session board'], ['summary', 'Daily summary'], ['search', 'Find bookings']] as Array<[Tab, string]>).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'is-active' : ''} onClick={() => setTab(k)}>{l}</button>)}
      </div>

      {tab === 'sessions' && <section className="chn-card">
        {canManage && showSessionForm && <form className="chn-form" onSubmit={createSession}>
          <h2 className="chn-wide">Schedule a session</h2>
          <label>Doctor<select required value={sessionForm.doctorId} onChange={(e) => { const d = doctors.find((x) => x.id === Number(e.target.value)); setSessionForm({ ...sessionForm, doctorId: e.target.value, room: sessionForm.room || d?.consultationRoom || '' }); }}><option value="">Select doctor</option>{doctors.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.doctorCode})</option>)}</select></label>
          <label>Date<input type="date" required value={sessionForm.sessionDate} onChange={(e) => setSessionForm({ ...sessionForm, sessionDate: e.target.value })} /></label>
          <label>Start time<input type="time" required value={sessionForm.startTime} onChange={(e) => setSessionForm({ ...sessionForm, startTime: e.target.value })} /></label>
          <label>End time<input type="time" value={sessionForm.endTime} onChange={(e) => setSessionForm({ ...sessionForm, endTime: e.target.value })} /></label>
          <label>Room<input maxLength={80} value={sessionForm.room} onChange={(e) => setSessionForm({ ...sessionForm, room: e.target.value })} /></label>
          <label>Max patients<input type="number" min={1} max={500} required value={sessionForm.maxPatients} onChange={(e) => setSessionForm({ ...sessionForm, maxPatients: e.target.value })} /></label>
          <label>Doctor fee<input type="number" min={0} step="0.01" required value={sessionForm.doctorFee} onChange={(e) => setSessionForm({ ...sessionForm, doctorFee: e.target.value })} /></label>
          <label>Hospital fee<input type="number" min={0} step="0.01" required value={sessionForm.hospitalFee} onChange={(e) => setSessionForm({ ...sessionForm, hospitalFee: e.target.value })} /></label>
          <label className="chn-wide">Notes<input maxLength={500} value={sessionForm.notes} onChange={(e) => setSessionForm({ ...sessionForm, notes: e.target.value })} /></label>
          <div className="chn-wide chn-actions"><Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Schedule session'}</Button><Button type="button" variant="ghost" onClick={() => setShowSessionForm(false)}>Close</Button></div>
        </form>}
        <div className="chn-filters">
          <label>From<input type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} /></label>
          <label>To<input type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} /></label>
          <label>Doctor<select value={filters.doctorId} onChange={(e) => setFilters({ ...filters, doctorId: e.target.value })}><option value="">All doctors</option>{doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
          <label>Status<select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}><option value="">Any</option>{['scheduled', 'open', 'closed', 'cancelled'].map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></label>
          <label>Search<input placeholder="Code, room, doctor" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} /></label>
        </div>
        {loading ? <p className="chn-empty">Loading sessions…</p> : sessions.length === 0 ? <p className="chn-empty">No sessions match these filters.</p> : <div className="chn-scroll"><table className="chn-table"><thead><tr><th>Session</th><th>Doctor</th><th>Date / time</th><th>Room</th><th>Booked</th><th>Fees</th><th>Status</th><th></th></tr></thead><tbody>
          {sessions.map((s) => <tr key={s.id}><td>{s.sessionCode}</td><td>{s.doctorName}</td><td>{s.sessionDate}<small>{hhmm(s.startTime)}{s.endTime ? `–${hhmm(s.endTime)}` : ''}</small></td><td>{s.room ?? '—'}</td><td>{s.bookedCount}/{s.maxPatients}</td><td>{inr.format(s.totalFee)}<small>Dr {inr.format(s.doctorFee)} · Hosp {inr.format(s.hospitalFee)}</small></td><td><Badge tone={sessionTone(s.status)}>{label(s.status)}</Badge></td>
            <td><div className="chn-actions">
              <Button size="sm" variant="ghost" onClick={() => { setBoardId(s.id); setTab('board'); }}>Board</Button>
              {canBook && (s.status === 'scheduled' || s.status === 'open') && s.availableCount > 0 && <Button size="sm" variant="secondary" onClick={() => { setBookSessionId(String(s.id)); setTab('book'); }}>Book</Button>}
              {canManage && s.status === 'scheduled' && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setStatus(s, 'open')}>Open</Button>}
              {canManage && s.status === 'open' && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setStatus(s, 'closed')}>Close</Button>}
              {canManage && s.status === 'closed' && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setStatus(s, 'open')}>Reopen</Button>}
              {canManage && s.status !== 'cancelled' && <Button size="sm" variant="danger" onClick={() => openDialog({ type: 'cancelSession', session: s })}>Cancel</Button>}
            </div></td></tr>)}
        </tbody></table></div>}
      </section>}

      {tab === 'book' && <section className="chn-card">
        {!canBook ? <p className="chn-empty">You do not have permission to create bookings.</p> : <form className="chn-form" onSubmit={book}>
          <label className="chn-wide">Session<select required value={bookSessionId} onChange={(e) => setBookSessionId(e.target.value)}><option value="">Select an open session</option>{bookable.map((s) => <option key={s.id} value={s.id}>{s.sessionDate} {hhmm(s.startTime)} · {s.doctorName} · {s.room ?? 'no room'} · next no. {s.lastBookingNumber + 1} · {s.availableCount} left · {inr.format(s.totalFee)}</option>)}</select></label>
          {bookable.length === 0 && <p className="chn-wide chn-empty">No bookable sessions in the current session filter (Sessions tab).</p>}
          <div className="chn-wide"><PatientSearchField label="Patient" value={patient?.label ?? ''} onSelect={(p) => setPatient({ id: p.id, label: `${p.fullName} (${p.mrdNumber})` })} onQueryChange={(q) => { if (patient && q !== patient.label) setPatient(null); }} /></div>
          <label>Source<select value={bookingForm.source} onChange={(e) => setBookingForm({ ...bookingForm, source: e.target.value })}><option value="walk_in">Walk-in</option><option value="phone">Phone</option><option value="agent">Agent</option></select></label>
          {bookingForm.source === 'agent' && <><label>Agent name<input required maxLength={120} value={bookingForm.agentName} onChange={(e) => setBookingForm({ ...bookingForm, agentName: e.target.value })} /></label><label>Agent reference<input maxLength={60} value={bookingForm.agentRef} onChange={(e) => setBookingForm({ ...bookingForm, agentRef: e.target.value })} /></label></>}
          <label>Payment<select value={bookingForm.paymentStatus} onChange={(e) => setBookingForm({ ...bookingForm, paymentStatus: e.target.value })}><option value="paid">Paid now</option><option value="unpaid">Pay at counter</option><option value="credit">Credit (agent)</option></select></label>
          {bookingForm.paymentStatus === 'paid' && <label>Method<select value={bookingForm.paymentMethod} onChange={(e) => setBookingForm({ ...bookingForm, paymentMethod: e.target.value })}>{PAYMENT_METHODS.map((m) => <option key={m} value={m}>{label(m)}</option>)}</select></label>}
          <label className="chn-wide">Notes<input maxLength={500} value={bookingForm.notes} onChange={(e) => setBookingForm({ ...bookingForm, notes: e.target.value })} /></label>
          <div className="chn-wide"><Button type="submit" disabled={busy || !bookSessionId || !patient}>{busy ? 'Booking…' : 'Book and issue number'}</Button></div>
        </form>}
      </section>}

      {tab === 'board' && <section className="chn-card">
        <div className="chn-filters"><label>Session<select value={boardId ?? ''} onChange={(e) => setBoardId(e.target.value ? Number(e.target.value) : null)}><option value="">Select session</option>{sessions.map((s) => <option key={s.id} value={s.id}>{s.sessionDate} {hhmm(s.startTime)} · {s.doctorName} · {s.sessionCode}</option>)}</select></label>
          {board && <div className="chn-actions"><Button size="sm" variant="secondary" onClick={() => void loadBoard(board.id)}>Refresh</Button><Button size="sm" variant="secondary" onClick={() => setPrintMode('list')}>Print booking list</Button></div>}</div>
        {!board ? <p className="chn-empty">Select a session to see its board.</p> : <>
          <div className="chn-stats"><span>Doctor<strong>{board.doctorName}</strong></span><span>Date<strong>{board.sessionDate} {hhmm(board.startTime)}</strong></span><span>Room<strong>{board.room ?? '—'}</strong></span><span>Booked<strong>{board.bookedCount}/{board.maxPatients}</strong></span><span>Now waiting<strong>{board.bookings.filter((b) => b.status === 'arrived').map((b) => b.bookingNumber).join(', ') || '—'}</strong></span><span>Status<strong>{label(board.status)}</strong></span></div>
          {board.cancelReason && <Alert tone="warning">Cancelled: {board.cancelReason}</Alert>}
          {board.bookings.length === 0 ? <p className="chn-empty">No bookings in this session yet.</p> : <div className="chn-scroll"><table className="chn-table"><thead><tr><th>No.</th><th>Patient</th><th>Source</th><th>Fee</th><th>Status</th><th className="chn-noprint"></th></tr></thead><tbody>{board.bookings.map((b) => bookingRow(b))}</tbody></table></div>}
        </>}
      </section>}

      {tab === 'summary' && <section className="chn-card">
        <div className="chn-filters"><label>Session date<input type="date" value={summaryDate} onChange={(e) => setSummaryDate(e.target.value)} /></label><div className="chn-actions"><Button size="sm" onClick={loadSummary} disabled={busy}>Load</Button>{summary && <Button size="sm" variant="secondary" onClick={() => setPrintMode('summary')}>Print</Button>}</div></div>
        {!summary ? <p className="chn-empty">Choose a date and load the summary.</p> : summary.sessions.length === 0 ? <p className="chn-empty">No sessions on {summary.date}.</p> : <div className="chn-scroll"><SummaryTable summary={summary} row={summaryRow} /></div>}
      </section>}

      {tab === 'search' && <section className="chn-card">
        <form className="chn-filters" onSubmit={(e) => { e.preventDefault(); void run(runSearch, 'Unable to search bookings'); }}>
          <label>Search<input placeholder="Ref, patient, UHID, agent" value={searchFilters.search} onChange={(e) => setSearchFilters({ ...searchFilters, search: e.target.value })} /></label>
          <label>Status<select value={searchFilters.status} onChange={(e) => setSearchFilters({ ...searchFilters, status: e.target.value })}><option value="">Any</option>{['booked', 'arrived', 'consulted', 'absent', 'cancelled', 'refunded'].map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></label>
          <label>Refund due<select value={searchFilters.refundDue} onChange={(e) => setSearchFilters({ ...searchFilters, refundDue: e.target.value })}><option value="">Any</option><option value="true">Yes</option></select></label>
          <label>From<input type="date" value={searchFilters.from} onChange={(e) => setSearchFilters({ ...searchFilters, from: e.target.value })} /></label>
          <label>To<input type="date" value={searchFilters.to} onChange={(e) => setSearchFilters({ ...searchFilters, to: e.target.value })} /></label>
          <Button type="submit" size="sm" disabled={busy}>Search</Button>
        </form>
        {searchResults === null ? <p className="chn-empty">Search by reference, patient or agent.</p> : searchResults.length === 0 ? <p className="chn-empty">No bookings found.</p> : <div className="chn-scroll"><table className="chn-table"><thead><tr><th>No.</th><th>Session</th><th>Patient</th><th>Source</th><th>Fee</th><th>Status</th><th></th></tr></thead><tbody>{searchResults.map((b) => bookingRow(b, true))}</tbody></table></div>}
      </section>}

      {slip && <section className="chn-card chn-slip-preview"><h2>Booking slip</h2><SlipBody slip={slip} /><div className="chn-actions"><Button onClick={() => setPrintMode('slip')}>Print slip</Button><Button variant="ghost" onClick={() => setSlip(null)}>Close</Button></div></section>}
    </div>

    <div className="chn-print-area" aria-hidden={!printMode}>
      {printMode === 'slip' && slip && <SlipBody slip={slip} />}
      {printMode === 'list' && board && <><h2>Session booking list — {board.sessionCode}</h2><p>{board.doctorName} · {board.sessionDate} {hhmm(board.startTime)} · Room {board.room ?? '—'} · {board.bookedCount}/{board.maxPatients}</p><table className="chn-table"><thead><tr><th>No.</th><th>Patient</th><th>UHID</th><th>Source</th><th>Fee</th><th>Payment</th><th>Status</th></tr></thead><tbody>{board.bookings.map((b) => <tr key={b.id}><td>{b.bookingNumber}</td><td>{b.patientName}</td><td>{b.patientMrd}</td><td>{label(b.source)}{b.agentName ? ` (${b.agentName})` : ''}</td><td>{inr.format(b.totalFee)}</td><td>{label(b.paymentStatus)}</td><td>{label(b.status)}</td></tr>)}</tbody></table></>}
      {printMode === 'summary' && summary && <><h2>Daily channelling summary — {summary.date}</h2><SummaryTable summary={summary} row={summaryRow} /></>}
    </div>

    <ConfirmDialog open={!!dialog} tone={dialog?.type === 'settle' || dialog?.type === 'transfer' ? 'primary' : 'danger'} confirming={busy}
      title={dialog?.type === 'cancelSession' ? 'Cancel session' : dialog?.type === 'cancelBooking' ? 'Cancel booking' : dialog?.type === 'refund' ? 'Record refund' : dialog?.type === 'transfer' ? 'Transfer booking' : 'Record payment'}
      confirmLabel={dialogValid ? 'Confirm' : 'Complete the form'} onCancel={() => setDialog(null)} onConfirm={() => { if (dialogValid) confirmDialog(); }}
      message={<div className="chn-dialog">
        {dialog?.type === 'cancelSession' && <p>Cancel {dialog.session.sessionCode} ({dialog.session.doctorName}, {dialog.session.sessionDate})? All {dialog.session.bookedCount} active booking(s) will be cancelled and paid ones flagged for refund.</p>}
        {dialog && dialog.type !== 'cancelSession' && <p>{dialog.booking.bookingRef} · No. {dialog.booking.bookingNumber} · {dialog.booking.patientName} · {inr.format(dialog.booking.totalFee)} ({label(dialog.booking.paymentStatus)})</p>}
        {(dialog?.type === 'cancelSession' || dialog?.type === 'cancelBooking' || dialog?.type === 'transfer') && <label>Reason{dialog.type === 'transfer' ? ' (optional)' : ''}<input maxLength={500} value={dialogForm.reason} onChange={(e) => setDialogForm({ ...dialogForm, reason: e.target.value })} /></label>}
        {((dialog?.type === 'cancelBooking' && dialog.booking.paymentStatus === 'paid') || dialog?.type === 'refund') && <><label>Refund amount<input type="number" min={0} step="0.01" max={dialog.booking.totalFee} value={dialogForm.refundAmount} onChange={(e) => setDialogForm({ ...dialogForm, refundAmount: e.target.value })} /></label><label>Refund method<select value={dialogForm.refundMethod} onChange={(e) => setDialogForm({ ...dialogForm, refundMethod: e.target.value })}>{PAYMENT_METHODS.map((m) => <option key={m} value={m}>{label(m)}</option>)}</select></label></>}
        {dialog?.type === 'settle' && <label>Payment method<select value={dialogForm.paymentMethod} onChange={(e) => setDialogForm({ ...dialogForm, paymentMethod: e.target.value })}>{PAYMENT_METHODS.map((m) => <option key={m} value={m}>{label(m)}</option>)}</select></label>}
        {dialog?.type === 'transfer' && <label>Target session<select value={dialogForm.targetSessionId} onChange={(e) => setDialogForm({ ...dialogForm, targetSessionId: e.target.value })}><option value="">Select session of the same doctor</option>{transferTargets.map((s) => <option key={s.id} value={s.id}>{s.sessionDate} {hhmm(s.startTime)} · {s.sessionCode} · {s.availableCount} left</option>)}</select></label>}
      </div>} />
  </div>;
}

function SlipBody({ slip }: { slip: BookingDetail }) {
  return <div className="chn-slip">
    <div className="chn-slip-no"><span>No.</span><strong>{slip.bookingNumber}</strong></div>
    <dl>
      <dt>Booking</dt><dd>{slip.bookingRef}</dd>
      <dt>Patient</dt><dd>{slip.patientName} ({slip.patientMrd})</dd>
      <dt>Doctor</dt><dd>{slip.session?.doctorName}</dd>
      <dt>Session</dt><dd>{slip.session?.sessionDate} {hhmm(slip.session?.startTime)} · {slip.session?.sessionCode}</dd>
      <dt>Room</dt><dd>{slip.session?.room ?? '—'}</dd>
      <dt>Doctor fee</dt><dd>{inr.format(slip.doctorFee)}</dd>
      <dt>Hospital fee</dt><dd>{inr.format(slip.hospitalFee)}</dd>
      <dt>Total</dt><dd><strong>{inr.format(slip.totalFee)}</strong> · {label(slip.paymentStatus)}{slip.paymentMethod ? ` (${label(slip.paymentMethod)})` : ''}</dd>
      {slip.agentName && <><dt>Agent</dt><dd>{slip.agentName}{slip.agentRef ? ` / ${slip.agentRef}` : ''}</dd></>}
      <dt>Status</dt><dd>{label(slip.status)}{slip.refundAmount > 0 ? ` · refunded ${inr.format(slip.refundAmount)}` : ''}</dd>
    </dl>
    {slip.transfers.length > 0 && <div className="chn-slip-history"><strong>Transfer history</strong><ul>{slip.transfers.map((t) => <li key={t.id}>No. {t.fromBookingNumber} in {t.fromSession} → No. {t.toBookingNumber} in {t.toSession}{t.reason ? ` (${t.reason})` : ''}</li>)}</ul></div>}
  </div>;
}

function SummaryTable({ summary, row }: { summary: DailySummary; row: (name: string, f: DailySummary['totals'], key: string | number, bold?: boolean) => React.ReactNode }) {
  return <table className="chn-table"><thead><tr><th>Session</th><th>Bookings</th><th>Consulted</th><th>Absent</th><th>Cancelled</th><th>Collected</th><th>Refunded</th><th>Net</th><th>Doctor share</th><th>Hospital share</th><th>Outstanding</th></tr></thead>
    <tbody>{summary.sessions.map((s) => row(`${hhmm(s.startTime)} ${s.doctorName ?? ''} (${s.sessionCode}${s.status === 'cancelled' ? ', cancelled' : ''})`, s.summary, s.id))}{row('Total', summary.totals, 'total', true)}</tbody></table>;
}

export default ChannellingPage;
