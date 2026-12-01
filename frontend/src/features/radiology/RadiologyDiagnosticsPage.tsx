import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Loader } from '../../components/ui/Loader';
import { PageHeader } from '../../components/ui/PageHeader';
import { Select } from '../../components/ui/Select';
import { Table, type TableColumn } from '../../components/ui/Table';
import { getErrorMessage } from '../../lib/api';
import { hasPermission } from '../../lib/permissions';
import { useAuth } from '../auth/AuthContext';
import { radiologyApi, type CreateRadiologyOrderPayload, type RadiologyAddendum, type RadiologyCommunication, type RadiologyCommunicationQueueItem, type RadiologyModality, type RadiologyOrder, type RadiologyOrderStatus, type RadiologyPatientCandidate, type RadiologyReportArchive, type RadiologyResource, type RadiologyScheduleEvent, type ReferringDoctor, type UpdateRadiologyReportPayload } from './radiology.api';
import { PrintDocument, printThen } from '../../components/print/PrintDocument';
import { DiagnosticReportSheet } from '../../components/print/DiagnosticReportSheet';
import { useLetterhead } from '../../lib/hospital';
import { GST_OPTIONS } from '../../lib/gst';
import { QuickTestBill } from '../billing/QuickTestBill';
import './RadiologyDiagnosticsPage.css';

type Modal = 'order' | 'report' | 'communications' | 'schedule' | 'resources' | null;
const statusTone: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
  ordered: 'info', scheduled: 'warning', performed: 'warning', reported: 'success', cancelled: 'danger',
};

function dateLabel(value?: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export function RadiologyDiagnosticsPage() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const canCreate = hasPermission(user, 'radiology.create');
  // Bill only (patient pays for a scan and goes): needs billing rights.
  const canBill = hasPermission(user, 'billing.create');
  // Dashboard "Lab bill" / "Imaging bill" tiles link here with ?bill=1 to open the bill window straight away.
  const [quickBill, setQuickBill] = useState(() => canBill && searchParams.get('bill') === '1');
  const canUpdate = hasPermission(user, 'radiology.update');
  const canCancel = hasPermission(user, 'radiology.cancel');
  const canManageResources = hasPermission(user, 'radiology.resources.manage');
  const [showTypes, setShowTypes] = useState(false);
  const [modalities, setModalities] = useState<RadiologyModality[]>([]);
  const [orders, setOrders] = useState<RadiologyOrder[]>([]);
  const [worklistTotal, setWorklistTotal] = useState(0);
  const [summary, setSummary] = useState({ total: 0, pending: 0, inProgress: 0, reported: 0 });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [search, setSearch] = useState(() => searchParams.get('search')?.slice(0, 80) ?? '');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [status, setStatus] = useState<RadiologyOrderStatus | ''>('');
  const worklistRequestId = useRef(0);
  const [queue, setQueue] = useState<RadiologyCommunicationQueueItem[]>([]);
  const [queueTotal, setQueueTotal] = useState(0);
  const [queuePage, setQueuePage] = useState(1);
  const [queuePageSize, setQueuePageSize] = useState(25);
  const [queueSearch, setQueueSearch] = useState('');
  const [debouncedQueueSearch, setDebouncedQueueSearch] = useState('');
  const [queueLoading, setQueueLoading] = useState(true);
  const [queueError, setQueueError] = useState('');
  const queueRequestId = useRef(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [modal, setModal] = useState<Modal>(null);
  const [selectedOrder, setSelectedOrder] = useState<RadiologyOrder | null>(null);
  const [cancelTarget, setCancelTarget] = useState<RadiologyOrder | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const load = async () => {
    const currentRequest = ++worklistRequestId.current;
    setLoading(true); setError('');
    try {
      const [modalityRows, worklist] = await Promise.all([radiologyApi.listModalities(), radiologyApi.worklist({ page, pageSize, search: debouncedSearch || undefined, status: status || undefined })]);
      if (currentRequest !== worklistRequestId.current) return;
      setModalities(modalityRows); setOrders(worklist.items); setWorklistTotal(worklist.total); setSummary(worklist.summary);
      if (page > 1 && worklist.total <= (page - 1) * pageSize) setPage(Math.max(1, Math.ceil(worklist.total / pageSize)));
    } catch (err) { if (currentRequest === worklistRequestId.current) setError(getErrorMessage(err, 'Unable to load radiology worklist')); }
    finally { if (currentRequest === worklistRequestId.current) setLoading(false); }
  };
  useEffect(() => { const timer = setTimeout(() => setDebouncedSearch(search.trim().length >= 2 ? search.trim() : ''), 300); return () => clearTimeout(timer); }, [search]);
  useEffect(() => { void load(); }, [page, pageSize, debouncedSearch, status]);
  const loadQueue = async () => {
    const currentRequest = ++queueRequestId.current;
    setQueueLoading(true); setQueueError('');
    try {
      const result = await radiologyApi.communicationQueue({ page: queuePage, pageSize: queuePageSize, search: debouncedQueueSearch || undefined });
      if (currentRequest !== queueRequestId.current) return;
      setQueue(result.items); setQueueTotal(result.total);
      if (queuePage > 1 && result.total <= (queuePage - 1) * queuePageSize) setQueuePage(Math.max(1, Math.ceil(result.total / queuePageSize)));
    } catch (err) { if (currentRequest === queueRequestId.current) setQueueError(getErrorMessage(err, 'Unable to load finding contact queue')); }
    finally { if (currentRequest === queueRequestId.current) setQueueLoading(false); }
  };
  useEffect(() => { const timer = setTimeout(() => setDebouncedQueueSearch(queueSearch.trim().length >= 2 ? queueSearch.trim() : ''), 300); return () => clearTimeout(timer); }, [queueSearch]);
  useEffect(() => { void loadQueue(); }, [queuePage, queuePageSize, debouncedQueueSearch]);
  const openQueueCommunication = (row: RadiologyCommunicationQueueItem) => {
    setSelectedOrder(orders.find((order) => order.id === row.id) ?? { id: row.id, orderNumber: row.orderNumber, patientId: row.patientId, patientName: row.patientName, patientMrdNumber: row.patientMrdNumber, modalityId: row.modalityId, modalityName: '', studyName: row.studyName, priority: row.priority, status: row.status });
    setModal('communications');
  };
  const queueColumns: TableColumn<RadiologyCommunicationQueueItem>[] = [
    { key: 'priority', header: 'Priority', render: (row) => <div><Badge tone={row.priority === 'stat' ? 'danger' : row.priority === 'urgent' ? 'warning' : 'neutral'}>{row.priority.toUpperCase()}</Badge>{row.latestAddendumAt && <div className="ui-table__cell-sub">Correction follow-up</div>}</div> },
    { key: 'order', header: 'Order / patient', render: (row) => <div><div className="ui-table__cell-title">{row.orderNumber}</div><div className="ui-table__cell-sub">{row.patientName} / {row.patientMrdNumber}</div></div> },
    { key: 'study', header: 'Study', render: (row) => row.studyName },
    { key: 'since', header: 'Awaiting since', render: (row) => <div>{dateLabel(row.latestAddendumAt || (row.status === 'reported' ? row.reportedAt : row.performedAt))}<div className="ui-table__cell-sub">{row.latestAddendumAt ? 'Corrected' : row.status === 'reported' ? 'Final report' : 'Performed'}</div></div> },
    { key: 'attempts', header: 'Contact attempts', render: (row) => <div>{row.attemptCount} {row.attemptCount === 1 ? 'attempt' : 'attempts'}<div className="ui-table__cell-sub">{row.lastAttemptAt ? `Last: ${dateLabel(row.lastAttemptAt)}` : 'No attempts recorded'}</div></div> },
    { key: 'actions', header: 'Action', render: (row) => <Button size="sm" variant="secondary" onClick={() => openQueueCommunication(row)}>Communications</Button> },
  ];

  const columns = useMemo<TableColumn<RadiologyOrder>[]>(() => [
    { key: 'order', header: 'Order', render: (row) => <div><div className="ui-table__cell-title">{row.orderNumber}</div><div className="ui-table__cell-sub">{dateLabel(row.orderedAt)}</div></div> },
    { key: 'patient', header: 'Patient', render: (row) => <div><div className="ui-table__cell-title">{row.patientName || `Patient #${row.patientId}`}</div><div className="ui-table__cell-sub">{row.patientMrdNumber || `ID ${row.patientId}`}</div></div> },
    { key: 'study', header: 'Study', render: (row) => <div><div className="ui-table__cell-title">{row.studyName}</div><div className="ui-table__cell-sub">{row.modalityCode || row.modalityName} · {row.priority || 'routine'}</div></div> },
    { key: 'scheduled', header: 'Scheduled', render: (row) => row.scheduledAt ? <div><div>{dateLabel(row.scheduledAt)}</div><small>{row.resourceName || 'Unassigned resource'}</small></div> : 'Not scheduled' },
    { key: 'report', header: 'Report', render: (row) => row.report || row.impression ? <div><div className="ui-table__cell-title">Report available</div><div className="ui-table__cell-sub">{row.reportedAt ? dateLabel(row.reportedAt) : 'Draft report'}</div></div> : <span className="radiology-muted">Awaiting report</span> },
    { key: 'status', header: 'Status', render: (row) => <div><Badge tone={statusTone[row.status] || 'neutral'}>{row.status.replace('_', ' ')}</Badge>{row.status === 'cancelled' && row.cancellationReason && <div className="ui-table__cell-sub" title={row.cancellationReason}>Reason: {row.cancellationReason}</div>}</div> },
    { key: 'actions', header: 'Actions', render: (row) => <div className="radiology-actions">{canUpdate && ['ordered', 'scheduled'].includes(row.status) && <Button size="sm" variant="secondary" onClick={() => { setSelectedOrder(row); setModal('schedule'); }}>{row.scheduledAt ? 'Reschedule' : 'Schedule'}</Button>}{canUpdate && ['ordered', 'scheduled'].includes(row.status) && <Button size="sm" variant="secondary" onClick={() => void markPerformed(row)}>Mark performed</Button>}{(row.status === 'performed' && canUpdate || row.status === 'reported') && <Button size="sm" variant="secondary" onClick={() => { setSelectedOrder(row); setModal('report'); }}>{row.status === 'reported' ? 'View final report' : row.report ? 'Edit draft' : 'Enter report'}</Button>}{['performed', 'reported'].includes(row.status) && <Button size="sm" variant="secondary" onClick={() => { setSelectedOrder(row); setModal('communications'); }}>Communications</Button>}{canCancel && ['ordered', 'scheduled'].includes(row.status) && <Button size="sm" variant="secondary" onClick={() => { setCancelTarget(row); setCancelReason(''); setError(''); }}>Cancel</Button>}</div> },
  ], [canUpdate, canCancel]);

  const cancelOrder = async () => {
    if (!cancelTarget) return;
    setSaving(true); setError(''); setNotice('');
    try { await radiologyApi.cancelOrder(cancelTarget.id, cancelReason.trim()); setCancelTarget(null); setNotice('Radiology order cancelled.'); void load(); }
    catch (err) { setError(getErrorMessage(err, 'Unable to cancel radiology order')); }
    finally { setSaving(false); }
  };

  const markPerformed = async (order: RadiologyOrder) => {
    setSaving(true); setError(''); setNotice('');
    try { await radiologyApi.updateReport(order.id, { status: 'performed' }); void load(); void loadQueue(); setNotice('Study marked performed.'); }
    catch (err) { setError(getErrorMessage(err, 'Unable to mark study performed')); }
    finally { setSaving(false); }
  };

  const saveOrder = async (payload: CreateRadiologyOrderPayload) => {
    setSaving(true); setError(''); setNotice('');
    try { await radiologyApi.createOrder(payload); setStatus(''); setSearch(''); setPage(1); if (page === 1 && !status && !debouncedSearch) void load(); setModal(null); setNotice('Radiology order created successfully.'); }
    catch (err) { setError(getErrorMessage(err, 'Unable to create radiology order')); }
    finally { setSaving(false); }
  };

  const saveReport = async (payload: UpdateRadiologyReportPayload) => {
    if (!selectedOrder) return;
    setSaving(true); setError(''); setNotice('');
    try { await radiologyApi.updateReport(selectedOrder.id, payload); void load(); void loadQueue(); setModal(null); setSelectedOrder(null); setNotice('Radiology report saved successfully.'); }
    catch (err) { setError(getErrorMessage(err, 'Unable to save radiology report')); }
    finally { setSaving(false); }
  };

  return <div className="radiology-page">
    {quickBill ? <QuickTestBill kind="radiology" onClose={() => setQuickBill(false)} /> : null}
    {showTypes ? <ImagingTypesPanel onClose={() => setShowTypes(false)} /> : null}
    <PageHeader title="Radiology diagnostics" subtitle="Coordinate imaging work, review the modality queue, and publish reports." actions={<div className="radiology-actions">{canBill && <Button size="sm" variant="secondary" onClick={() => setQuickBill(true)}>Bill imaging</Button>}{canManageResources && <Button size="sm" variant="secondary" onClick={() => setShowTypes(true)}>Imaging types &amp; prices</Button>}{canManageResources && <Button size="sm" variant="secondary" onClick={() => setModal('resources')}>Manage resources</Button>}{canCreate && <Button size="sm" onClick={() => setModal('order')}>Order imaging</Button>}</div>} />
    {error ? <Alert tone="error">{error}</Alert> : null}
    {notice ? <Alert tone="success">{notice}</Alert> : null}
    <div className="radiology-kpis" aria-label="Radiology summary">
      <article><span>Total studies</span><strong>{summary.total}</strong><small>All imaging requests</small></article>
      <article className="radiology-kpi--amber"><span>Pending worklist</span><strong>{summary.pending}</strong><small>Awaiting completion</small></article>
      <article className="radiology-kpi--blue"><span>In progress</span><strong>{summary.inProgress}</strong><small>Being acquired or read</small></article>
      <article className="radiology-kpi--green"><span>Reported</span><strong>{summary.reported}</strong><small>Reports available to care teams</small></article>
    </div>
    <section className="radiology-section radiology-worklist">
      <div className="radiology-section__heading"><div><span className="radiology-eyebrow">IMAGING WORKLIST</span><h2>Radiology orders</h2><p>Track studies from request through final report.</p></div><div className="radiology-actions"><Select label="Status" value={status} onChange={(event) => { setStatus(event.target.value as RadiologyOrderStatus | ''); setPage(1); }} options={[{ value: '', label: 'All statuses' }, ...(['ordered', 'scheduled', 'performed', 'reported', 'cancelled'] as const).map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) }))]} /><Button variant="secondary" size="sm" onClick={() => void load()}>Refresh</Button></div></div>
      <Table columns={columns} rows={orders} rowKey={(row) => row.id} loading={loading} searchPlaceholder="Search order, patient, or study (2+ characters)" emptyMessage="No matching radiology orders found." serverPagination={{ page, pageSize, total: worklistTotal, search, onPageChange: setPage, onPageSizeChange: (size) => { setPageSize(size); setPage(1); }, onSearchChange: (value) => { setSearch(value); setPage(1); } }} />
    </section>
    <section className="radiology-section radiology-communication-queue" aria-label="Radiology finding communication follow-up">
      <div className="radiology-section__heading"><div><span className="radiology-eyebrow">FINDINGS / CONTACT FOLLOW-UP</span><h2>Finding communication follow-up ({queueTotal})</h2><p>Performed urgent and STAT studies, plus corrected final reports, awaiting confirmed delivery.</p></div><Button variant="secondary" size="sm" onClick={() => void loadQueue()}>Refresh queue</Button></div>
      {queueError && <Alert tone="error">{queueError}</Alert>}
      <Table columns={queueColumns} rows={queue} rowKey={(row) => row.id} loading={queueLoading} searchPlaceholder="Search order, patient, or study (2+ characters)" emptyMessage="No urgent, STAT, or corrected findings awaiting communication." serverPagination={{ page: queuePage, pageSize: queuePageSize, total: queueTotal, search: queueSearch, onPageChange: setQueuePage, onPageSizeChange: (size) => { setQueuePageSize(size); setQueuePage(1); }, onSearchChange: (value) => { setQueueSearch(value); setQueuePage(1); } }} />
    </section>
    {modal === 'order' ? <OrderForm modalities={modalities} saving={saving} onClose={() => setModal(null)} onSubmit={(payload) => void saveOrder(payload)} /> : null}
    {modal === 'report' && selectedOrder ? selectedOrder.status === 'reported' ? <FinalReportView order={selectedOrder} canUpdate={canUpdate} onClose={() => { setModal(null); setSelectedOrder(null); }} /> : <ReportForm order={selectedOrder} saving={saving} onClose={() => { setModal(null); setSelectedOrder(null); }} onSubmit={(payload) => void saveReport(payload)} /> : null}
    {modal === 'communications' && selectedOrder ? <CommunicationView order={selectedOrder} canUpdate={canUpdate} onRecorded={() => void loadQueue()} onClose={() => { setModal(null); setSelectedOrder(null); void loadQueue(); }} /> : null}
    {modal === 'schedule' && selectedOrder ? <ScheduleView order={selectedOrder} onSaved={(updated) => { void load(); setSelectedOrder(updated); setNotice('Study schedule saved.'); }} onClose={() => { setModal(null); setSelectedOrder(null); }} /> : null}
    {modal === 'resources' ? <ResourceManager modalities={modalities} onClose={() => setModal(null)} /> : null}
    {cancelTarget && <ModalShell title="Cancel radiology order" eyebrow={cancelTarget.orderNumber} onClose={() => setCancelTarget(null)}><form className="radiology-form" onSubmit={(event) => { event.preventDefault(); void cancelOrder(); }}><p>Cancel the unperformed study for {cancelTarget.patientName || `patient #${cancelTarget.patientId}`}?</p><label className="radiology-textarea"><span>Reason</span><textarea required minLength={5} maxLength={500} rows={3} value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} /></label>{error && <Alert tone="error">{error}</Alert>}<FormFooter saving={saving} onClose={() => setCancelTarget(null)} submitLabel="Cancel order" disabled={cancelReason.trim().length < 5} /></form></ModalShell>}
  </div>;
}

function ModalShell({ title, eyebrow, onClose, children, className = '' }: { title: string; eyebrow: string; onClose: () => void; children: React.ReactNode; className?: string }) {
  return <div className="radiology-modal-backdrop" role="presentation" onClick={onClose}><section className={`radiology-modal ${className}`.trim()} role="dialog" aria-modal="true" aria-labelledby="radiology-modal-title" onClick={(event) => event.stopPropagation()}><div className="radiology-modal__header"><div><span className="radiology-eyebrow">{eyebrow}</span><h2 id="radiology-modal-title">{title}</h2></div><button type="button" onClick={onClose} aria-label={`Close ${title}`}>×</button></div>{children}</section></div>;
}

function OrderForm({ modalities, saving, onClose, onSubmit }: { modalities: RadiologyModality[]; saving: boolean; onClose: () => void; onSubmit: (payload: CreateRadiologyOrderPayload) => void }) {
  const [form, setForm] = useState({ patientId: '', modalityId: modalities[0]?.id ? String(modalities[0].id) : '', studyName: '', priority: 'routine' as CreateRadiologyOrderPayload['priority'], clinicalNotes: '', doctorId: '' });
  const [patientQuery, setPatientQuery] = useState('');
  const [patients, setPatients] = useState<RadiologyPatientCandidate[]>([]);
  const [patientError, setPatientError] = useState('');
  const [doctorSearch, setDoctorSearch] = useState('');
  const [doctors, setDoctors] = useState<ReferringDoctor[]>([]);
  const update = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));
  useEffect(() => {
    if (patientQuery.trim().length < 2 || form.patientId) { setPatients([]); return; }
    let active = true;
    const timer = window.setTimeout(() => { void radiologyApi.patients(patientQuery.trim()).then((rows) => { if (active) { setPatients(rows); setPatientError(''); } }).catch((err) => { if (active) setPatientError(getErrorMessage(err, 'Unable to search patients')); }); }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [patientQuery, form.patientId]);
  useEffect(() => {
    if (doctorSearch.trim().length < 2) { setDoctors([]); return; }
    let active = true;
    const timer = window.setTimeout(() => { void radiologyApi.doctors(doctorSearch.trim()).then((rows) => { if (active) setDoctors(rows); }).catch(() => { if (active) setDoctors([]); }); }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [doctorSearch]);
  return <ModalShell title="Order imaging" eyebrow="NEW RADIOLOGY ORDER" onClose={onClose}><form className="radiology-form" onSubmit={(event) => { event.preventDefault(); if (!form.patientId) return; onSubmit({ patientId: Number(form.patientId), modalityId: Number(form.modalityId), studyName: form.studyName, doctorId: form.doctorId ? Number(form.doctorId) : null, priority: form.priority, clinicalNotes: form.clinicalNotes || null }); }}>
    <div><Input label="Search patient by name or UHID" value={patientQuery} onChange={(event) => { setPatientQuery(event.target.value); update('patientId', ''); }} placeholder="Type at least 2 characters" />{patients.length > 0 && <Select label="Matching patients" value={form.patientId} onChange={(event) => { const patient = patients.find((row) => String(row.id) === event.target.value); update('patientId', event.target.value); if (patient) setPatientQuery(`${patient.fullName} (${patient.mrdNumber})`); }} options={[{ value: '', label: 'Select a patient' }, ...patients.map((patient) => ({ value: patient.id, label: `${patient.fullName} ? ${patient.mrdNumber}` }))]} />}{patientError && <Alert tone="error">{patientError}</Alert>}</div>
    <div className="radiology-form__grid"><Select label="Modality" required value={form.modalityId} onChange={(event) => update('modalityId', event.target.value)} options={[{ value: '', label: modalities.length ? 'Select a modality' : 'No modalities available' }, ...modalities.map((modality) => ({ value: modality.id, label: `${modality.name}${modality.code ? ` ? ${modality.code}` : ''}` }))]} /><Input label="Study name" required value={form.studyName} onChange={(event) => update('studyName', event.target.value)} placeholder="e.g. Chest X-ray AP view" /><Select label="Priority" value={form.priority} onChange={(event) => update('priority', event.target.value)} options={[{ value: 'routine', label: 'Routine' }, { value: 'urgent', label: 'Urgent' }, { value: 'stat', label: 'STAT' }]} /><Input label="Find referring doctor" value={doctorSearch} onChange={(event) => { setDoctorSearch(event.target.value); update('doctorId', ''); }} placeholder="Name, code, or registration" /><Select label="Referring doctor (optional)" value={form.doctorId} onChange={(event) => update('doctorId', event.target.value)} options={[{ value: '', label: 'No doctor selected' }, ...doctors.map((doctor) => ({ value: doctor.id, label: [doctor.name, doctor.doctorCode, doctor.medicalRegistrationNumber].join(' ? ') }))]} /></div>
    <label className="radiology-textarea"><span>Clinical notes</span><textarea rows={4} value={form.clinicalNotes} onChange={(event) => update('clinicalNotes', event.target.value)} placeholder="Symptoms, provisional diagnosis, or imaging instructions" /></label><FormFooter saving={saving} onClose={onClose} submitLabel="Create order" disabled={!modalities.length || !form.studyName.trim() || !form.patientId} /></form></ModalShell>;
}

function ReportForm({ order, saving, onClose, onSubmit }: { order: RadiologyOrder; saving: boolean; onClose: () => void; onSubmit: (payload: UpdateRadiologyReportPayload) => void }) {
  const [form, setForm] = useState({ report: order.report || '', impression: order.impression || '', status: 'reported' as UpdateRadiologyReportPayload['status'] });
  const [reviewAttested, setReviewAttested] = useState(false);
  const update = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));
  return <ModalShell title={`Report · ${order.studyName}`} eyebrow={order.orderNumber} onClose={onClose}><form className="radiology-form" onSubmit={(event) => { event.preventDefault(); onSubmit({ report: form.report, impression: form.impression || null, status: form.status, ...(form.status === 'reported' ? { reviewAttested } : {}) }); }}><div className="radiology-result-context"><strong>{order.patientName || `Patient #${order.patientId}`}</strong><span>{order.patientMrdNumber || `Patient ID ${order.patientId}`} · {order.modalityName} · {order.priority || 'routine'} priority</span></div><label className="radiology-textarea"><span>Report</span><textarea rows={4} required value={form.report} onChange={(event) => update('report', event.target.value)} placeholder="Enter the radiologist's report" /></label><div className="radiology-form__grid"><label className="radiology-textarea"><span>Impression{form.status === 'reported' ? ' *' : ''}</span><textarea rows={3} required={form.status === 'reported'} value={form.impression} onChange={(event) => update('impression', event.target.value)} placeholder="Conclusion, e.g. No active lung lesion. Normal cardiac size." /></label></div><Alert tone="warning">Finalizing locks this report. Corrections are recorded as dated addenda.</Alert><Select label="Report action" value={form.status} onChange={(event) => update('status', event.target.value)} options={[{ value: 'reported', label: 'Finalize report' }, { value: 'performed', label: 'Save draft' }]} />{form.status === 'reported' && <label className="radiology-report-attestation"><input type="checkbox" checked={reviewAttested} onChange={(event) => setReviewAttested(event.target.checked)} />I reviewed the patient identifier, imaging study, report, and impression before finalizing.</label>}<FormFooter saving={saving} onClose={onClose} submitLabel={form.status === 'reported' ? 'Finalize report' : 'Save draft'} disabled={form.status === 'reported' && (!reviewAttested || !form.impression.trim())} /></form></ModalShell>;
}

function FinalReportView({ order, canUpdate, onClose }: { order: RadiologyOrder; canUpdate: boolean; onClose: () => void }) {
  const [addenda, setAddenda] = useState<RadiologyAddendum[]>([]);
  const [reason, setReason] = useState('');
  const [addendum, setAddendum] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [archive, setArchive] = useState<RadiologyReportArchive | null>(null);
  const [loadingArchive, setLoadingArchive] = useState(false);
  const [archiveError, setArchiveError] = useState('');
  useEffect(() => {
    let active = true;
    radiologyApi.listAddenda(order.id).then((rows) => { if (active) setAddenda(rows); }).catch((err) => { if (active) setError(getErrorMessage(err, 'Unable to load report addenda')); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [order.id]);
  const saveAddendum = async (event: React.FormEvent) => {
    event.preventDefault(); setSaving(true); setError('');
    try {
      const row = await radiologyApi.addAddendum(order.id, { reason: reason.trim(), addendum: addendum.trim() });
      setAddenda((current) => [...current, row]); setReason(''); setAddendum('');
    } catch (err) { setError(getErrorMessage(err, 'Unable to save report addendum')); }
    finally { setSaving(false); }
  };
  const loadArchive = async () => { setLoadingArchive(true); setArchiveError(''); try { setArchive(await radiologyApi.getReportArchive(order.id)); } catch (err) { setArchiveError(getErrorMessage(err, 'Unable to load final report archive')); } finally { setLoadingArchive(false); } };
  // Letterhead print: mount the sheet, open the print dialog, then unmount.
  const letterhead = useLetterhead();
  const [printing, setPrinting] = useState(false);
  useEffect(() => { if (!printing) return; const timer = window.setTimeout(() => { printThen(() => setPrinting(false)); }, letterhead ? 150 : 2500); return () => window.clearTimeout(timer); }, [printing, letterhead]);
  return <>{printing ? <PrintDocument><DiagnosticReportSheet letterhead={letterhead} title={`${order.modalityName || 'Imaging'} report`} footerRef={order.orderNumber}
    fields={[{ label: 'Patient', value: order.patientName || `Patient #${order.patientId}` }, { label: 'UHID', value: order.patientMrdNumber }, { label: 'Study No', value: order.orderNumber }, { label: 'Referred by', value: order.doctorName || 'Self' }, { label: 'Performed', value: order.performedAt ? dateLabel(order.performedAt) : null }, { label: 'Reported', value: order.reportedAt ? dateLabel(order.reportedAt) : null }]}
    signatures={['Radiographer', `${order.reportedBy || 'Radiologist'} · Radiologist`]}>
    <h2>{order.studyName}</h2>
    <div className="dx-report__body">{order.report || 'No report text recorded.'}</div>
    {order.impression ? <><h2>Impression</h2><p className="dx-report__impression">{order.impression}</p></> : null}
    {addenda.length ? <><h2>Addenda</h2>{addenda.map((row) => <p key={row.id}><strong>{dateLabel(row.createdAt)} · {row.authorName || 'Radiologist'}:</strong> {row.addendum} <small>(Reason: {row.reason})</small></p>)}</> : null}
  </DiagnosticReportSheet></PrintDocument> : null}
  <ModalShell title={`Final report · ${order.studyName}`} eyebrow={order.orderNumber} onClose={onClose} className="radiology-report">
    <div className="radiology-form">
      <div className="radiology-result-context"><strong>{order.patientName || `Patient #${order.patientId}`}</strong><span>{order.patientMrdNumber || `Patient ID ${order.patientId}`} · {order.modalityName}</span></div>
      <dl className="radiology-report__details"><div><dt>Study</dt><dd>{order.studyName}</dd></div><div><dt>Order number</dt><dd>{order.orderNumber}</dd></div><div><dt>Priority</dt><dd>{order.priority || 'routine'}</dd></div><div><dt>Ordered</dt><dd>{dateLabel(order.orderedAt)}</dd></div><div><dt>Performed</dt><dd>{dateLabel(order.performedAt)}</dd></div><div><dt>Finalized</dt><dd>{dateLabel(order.reportedAt)}</dd></div><div><dt>Reporting staff</dt><dd>{order.reportedBy || 'Not recorded'}</dd></div></dl>
      <div className="radiology-report__notice"><Alert tone="info">The original final report is preserved. Corrections are dated addenda.</Alert></div>
      <section><h3>Report</h3><p>{order.report || 'No report text recorded.'}</p></section>
      {order.impression && <section><h3>Impression</h3><p>{order.impression}</p></section>}
      {archive && <section><h3>Final report archive</h3><p>This immutable snapshot was archived {dateLabel(archive.archivedAt)}. Checksum: <code>{archive.checksum}</code></p><p>{archive.snapshot.report.reportText || 'No report text recorded.'}</p>{archive.snapshot.report.impression && <p>Impression: {archive.snapshot.report.impression}</p>}<small>Finalized by {archive.snapshot.review.reportedByName || `staff #${archive.snapshot.review.reportedById || 'unknown'}`}</small></section>}
      <section><h3>Addenda</h3>{loading ? <Loader size="sm" variant="block" label="Loading addenda…" /> : addenda.length ? addenda.map((row) => <article key={row.id}><strong>{dateLabel(row.createdAt)} · {row.authorName || 'Former user'}</strong><p>Reason: {row.reason}</p><p>{row.addendum}</p></article>) : <p>No addenda recorded.</p>}</section>
      {error && <Alert tone="error">{error}</Alert>}
      {archiveError && <Alert tone="error">{archiveError}</Alert>}
      {canUpdate && <form className="radiology-form radiology-report__correction" onSubmit={(event) => void saveAddendum(event)}><h3>Add a correction</h3><Input label="Reason" required minLength={5} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} /><label className="radiology-textarea"><span>Addendum</span><textarea required rows={4} maxLength={10000} value={addendum} onChange={(event) => setAddendum(event.target.value)} /></label><Button type="submit" loading={saving} disabled={saving || reason.trim().length < 5 || !addendum.trim()}>Save addendum</Button></form>}
      <div className="radiology-modal__footer radiology-report__actions"><Button type="button" variant="secondary" onClick={onClose}>Close</Button>{!archive && <Button type="button" variant="secondary" loading={loadingArchive} onClick={() => void loadArchive()}>View report archive</Button>}<Button type="button" disabled={loading || Boolean(error)} onClick={() => setPrinting(true)}>Print report</Button></div>
    </div>
  </ModalShell></>;
}

function ResourceManager({ modalities, onClose }: { modalities: RadiologyModality[]; onClose: () => void }) {
  const [resources, setResources] = useState<RadiologyResource[]>([]);
  const [form, setForm] = useState({ modalityId: '', code: '', name: '', location: '' });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    radiologyApi.listResources().then((rows) => { if (active) setResources(rows); }).catch((err) => { if (active) setError(getErrorMessage(err, 'Unable to load resources')); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  const create = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const row = await radiologyApi.createResource({ modalityId: Number(form.modalityId), code: form.code.trim().toUpperCase(), name: form.name.trim(), location: form.location.trim() || null });
      setResources((current) => [...current, row]); setForm({ modalityId: '', code: '', name: '', location: '' });
    } catch (err) { setError(getErrorMessage(err, 'Unable to create resource')); }
    finally { setBusy(false); }
  };
  const toggle = async (resource: RadiologyResource) => {
    setBusy(true); setError('');
    try { const updated = await radiologyApi.setResourceActive(resource.id, !resource.isActive); setResources((current) => current.map((row) => row.id === updated.id ? updated : row)); }
    catch (err) { setError(getErrorMessage(err, 'Unable to update resource')); }
    finally { setBusy(false); }
  };
  return <ModalShell title="Radiology resources" eyebrow="SCANNERS AND ROOMS" onClose={onClose}><div className="radiology-form">
    {error && <Alert tone="error">{error}</Alert>}
    <section><h3>Configured resources</h3>{loading ? <Loader size="sm" variant="block" label="Loading…" /> : resources.length ? resources.map((resource) => <article key={resource.id}><strong>{resource.name} · {resource.code}</strong><p>{modalities.find((modality) => modality.id === resource.modalityId)?.name || `Modality #${resource.modalityId}`}{resource.location ? ` · ${resource.location}` : ''} · {resource.isActive ? 'Active' : 'Inactive'}</p><Button size="sm" variant="secondary" disabled={busy} onClick={() => void toggle(resource)}>{resource.isActive ? 'Deactivate' : 'Activate'}</Button></article>) : <p>No resources configured.</p>}</section>
    <form className="radiology-form" onSubmit={(event) => void create(event)}><h3>Add scanner or room</h3><div className="radiology-form__grid"><Select label="Modality" required value={form.modalityId} onChange={(event) => setForm((current) => ({ ...current, modalityId: event.target.value }))} options={[{ value: '', label: 'Select modality' }, ...modalities.map((modality) => ({ value: modality.id, label: modality.name }))]} /><Input label="Resource code" required minLength={2} maxLength={40} value={form.code} onChange={(event) => setForm((current) => ({ ...current, code: event.target.value }))} placeholder="e.g. CT-ROOM-1" /><Input label="Name" required minLength={2} maxLength={160} value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} placeholder="e.g. CT Scanner 1" /><Input label="Location" maxLength={160} value={form.location} onChange={(event) => setForm((current) => ({ ...current, location: event.target.value }))} placeholder="Building and room" /></div><Button type="submit" loading={busy} disabled={busy || !form.modalityId || !form.code.trim() || !form.name.trim()}>Add resource</Button></form>
    <Button type="button" variant="secondary" onClick={onClose}>Close</Button>
  </div></ModalShell>;
}

function ScheduleView({ order, onSaved, onClose }: { order: RadiologyOrder; onSaved: (order: RadiologyOrder) => void; onClose: () => void }) {
  const localTime = (value: string | Date) => {
    const date = new Date(value);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  };
  const [scheduledAt, setScheduledAt] = useState(localTime(order.scheduledAt || new Date(Date.now() + 24 * 60 * 60_000)));
  const [durationMinutes, setDurationMinutes] = useState(order.scheduledAt && order.scheduledEndAt ? String(Math.round((new Date(order.scheduledEndAt).getTime() - new Date(order.scheduledAt).getTime()) / 60_000)) : '30');
  const [resourceId, setResourceId] = useState(order.resourceId ? String(order.resourceId) : '');
  const [resources, setResources] = useState<RadiologyResource[]>([]);
  const [reason, setReason] = useState('');
  const [events, setEvents] = useState<RadiologyScheduleEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    Promise.all([radiologyApi.listScheduleEvents(order.id), radiologyApi.listResources()]).then(([rows, available]) => { if (active) { setEvents(rows); setResources(available); } }).catch((err) => { if (active) setError(getErrorMessage(err, 'Unable to load schedule details')); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [order.id]);
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); setSaving(true); setError('');
    try {
      const updated = await radiologyApi.scheduleOrder(order.id, { scheduledAt: new Date(scheduledAt).toISOString(), durationMinutes: Number(durationMinutes), resourceId: resourceId ? Number(resourceId) : null, reason: reason.trim() || null });
      onSaved(updated);
      setEvents(await radiologyApi.listScheduleEvents(order.id));
      setReason('');
    } catch (err) { setError(getErrorMessage(err, 'Unable to save study schedule')); }
    finally { setSaving(false); }
  };
  return <ModalShell title={`Schedule · ${order.studyName}`} eyebrow={order.orderNumber} onClose={onClose}><div className="radiology-form">
    <div className="radiology-result-context"><strong>{order.patientName || `Patient #${order.patientId}`}</strong><span>{order.patientMrdNumber || `Patient ID ${order.patientId}`} · {order.modalityName}</span></div>
    <Alert tone="info">Selecting a resource checks for overlapping booked studies. Unassigned bookings do not reserve equipment.</Alert>
    {error && <Alert tone="error">{error}</Alert>}
    <form className="radiology-form" onSubmit={(event) => void save(event)}><div className="radiology-form__grid"><Input label="Study date and time" type="datetime-local" required value={scheduledAt} onChange={(event) => setScheduledAt(event.target.value)} /><Select label="Duration" value={durationMinutes} onChange={(event) => setDurationMinutes(event.target.value)} options={[15, 30, 45, 60, 90, 120, 180, 240].map((minutes) => ({ value: minutes, label: `${minutes} minutes` }))} /><Select label="Scanner or room" value={resourceId} onChange={(event) => setResourceId(event.target.value)} options={[{ value: '', label: 'Unassigned (no collision check)' }, ...resources.filter((resource) => resource.modalityId === order.modalityId && (resource.isActive || resource.id === order.resourceId)).map((resource) => ({ value: resource.id, label: `${resource.name}${resource.location ? ` · ${resource.location}` : ''}${resource.isActive ? '' : ' (inactive)'}` }))]} /></div>{order.scheduledAt && <Input label="Reason for rescheduling" required minLength={5} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />}<Button type="submit" loading={saving} disabled={loading || saving || !scheduledAt || Boolean(order.scheduledAt && reason.trim().length < 5)}>Save schedule</Button></form>
    <section><h3>Schedule history</h3>{loading ? <Loader size="sm" variant="block" label="Loading…" /> : events.length ? events.map((row) => <article key={row.id}><strong>{dateLabel(row.scheduledAt)} to {dateLabel(row.scheduledEndAt)}</strong><p>{row.resourceId ? resources.find((resource) => resource.id === row.resourceId)?.name || `Resource #${row.resourceId}` : 'Unassigned resource'} · {row.previousAt ? `Changed from ${dateLabel(row.previousAt)}` : 'Initial booking'}{row.reason ? ` · ${row.reason}` : ''}</p><small>{row.actorName || 'Former user'} · {dateLabel(row.createdAt)}</small></article>) : <p>No schedule recorded.</p>}</section>
    <Button type="button" variant="secondary" onClick={onClose}>Close</Button>
  </div></ModalShell>;
}

function CommunicationView({ order, canUpdate, onRecorded, onClose }: { order: RadiologyOrder; canUpdate: boolean; onRecorded: () => void; onClose: () => void }) {
  const [rows, setRows] = useState<RadiologyCommunication[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ outcome: 'attempted' as RadiologyCommunication['outcome'], method: 'phone' as RadiologyCommunication['method'], recipientName: '', findingSummary: '', note: '', occurredAt: new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16) });
  useEffect(() => {
    let active = true;
    radiologyApi.listCommunications(order.id).then((items) => { if (active) setRows(items); }).catch((err) => { if (active) setError(getErrorMessage(err, 'Unable to load communications')); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [order.id]);
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); setSaving(true); setError('');
    try {
      const row = await radiologyApi.recordCommunication(order.id, { outcome: form.outcome, method: form.method, recipientName: form.recipientName.trim(), findingSummary: form.findingSummary.trim(), note: form.note.trim() || null, occurredAt: new Date(form.occurredAt).toISOString() });
      setRows((current) => [...current, row]);
      onRecorded();
      setForm((current) => ({ ...current, note: '' }));
    } catch (err) { setError(getErrorMessage(err, 'Unable to record communication')); }
    finally { setSaving(false); }
  };
  return <ModalShell title={`Finding communications · ${order.studyName}`} eyebrow={order.orderNumber} onClose={onClose}>
    <div className="radiology-form">
      <div className="radiology-result-context"><strong>{order.patientName || `Patient #${order.patientId}`}</strong><span>{order.patientMrdNumber || `Patient ID ${order.patientId}`}</span></div>
      <Alert tone="warning">Record actual contact attempts and confirmed delivery. An in-app report notification does not confirm that urgent findings were received.</Alert>
      <section><h3>Communication history</h3>{loading ? <Loader size="sm" variant="block" label="Loading…" /> : rows.length ? rows.map((row) => <article key={row.id}><strong>{row.outcome === 'delivered' ? 'Delivered' : 'Attempted'} · {dateLabel(row.occurredAt)}</strong><p>{row.method.replace('_', ' ')} · {row.recipientName}</p><p>{row.findingSummary ?? 'Finding summary available after final report.'}</p>{row.note && <p>{row.note}</p>}<small>Recorded by {row.recorderName || 'Former user'} · {dateLabel(row.createdAt)}</small></article>) : <p>No communication recorded.</p>}</section>
      {error && <Alert tone="error">{error}</Alert>}
      {canUpdate && <form className="radiology-form" onSubmit={(event) => void save(event)}><h3>Record contact</h3><div className="radiology-form__grid"><Select label="Outcome" value={form.outcome} onChange={(event) => setForm((current) => ({ ...current, outcome: event.target.value as RadiologyCommunication['outcome'] }))} options={[{ value: 'attempted', label: 'Attempted contact' }, { value: 'delivered', label: 'Delivered to recipient' }]} /><Select label="Method" value={form.method} onChange={(event) => setForm((current) => ({ ...current, method: event.target.value as RadiologyCommunication['method'] }))} options={[{ value: 'phone', label: 'Phone' }, { value: 'in_person', label: 'In person' }, { value: 'secure_message', label: 'Secure message with receipt' }, { value: 'other', label: 'Other' }]} /><Input label="Recipient name" required maxLength={160} value={form.recipientName} onChange={(event) => setForm((current) => ({ ...current, recipientName: event.target.value }))} /><Input label="Contact time" type="datetime-local" required value={form.occurredAt} onChange={(event) => setForm((current) => ({ ...current, occurredAt: event.target.value }))} /></div><label className="radiology-textarea"><span>Finding communicated</span><textarea required minLength={5} maxLength={1000} rows={3} value={form.findingSummary} onChange={(event) => setForm((current) => ({ ...current, findingSummary: event.target.value }))} /></label><label className="radiology-textarea"><span>Notes (optional)</span><textarea maxLength={1000} rows={2} value={form.note} onChange={(event) => setForm((current) => ({ ...current, note: event.target.value }))} /></label><Button type="submit" loading={saving} disabled={saving || !form.occurredAt || form.recipientName.trim().length < 2 || form.findingSummary.trim().length < 5}>Record communication</Button></form>}
      <Button type="button" variant="secondary" onClick={onClose}>Close</Button>
    </div>
  </ModalShell>;
}

function FormFooter({ saving, onClose, submitLabel, disabled = false }: { saving: boolean; onClose: () => void; submitLabel: string; disabled?: boolean }) {
  return <div className="radiology-modal__footer"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" loading={saving} disabled={disabled}>{submitLabel}</Button></div>;
}

export default RadiologyDiagnosticsPage;

/** Imaging types the doctor can order (X-ray, USG, CT…) and the price billed for each. */
function ImagingTypesPanel({ onClose }: { onClose: () => void }) {
  type Row = Awaited<ReturnType<typeof radiologyApi.allModalities>>[number];
  const [rows, setRows] = useState<Row[] | null>(null);
  const [form, setForm] = useState({ code: '', name: '', price: '', gst: '0' });
  const [edits, setEdits] = useState<Record<number, { name: string; price: string; gst: string }>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const refresh = async () => setRows(await radiologyApi.allModalities());
  useEffect(() => { void refresh().catch((err) => { setRows([]); setError(getErrorMessage(err, 'Unable to load imaging types')); }); }, []);
  const run = async (task: () => Promise<unknown>) => { setBusy(true); setError(''); try { await task(); await refresh(); return true; } catch (err) { setError(getErrorMessage(err, 'Unable to save')); return false; } finally { setBusy(false); } };
  const clearEdit = (id: number) => { const next = { ...edits }; delete next[id]; setEdits(next); };
  const inUse = rows?.filter((r) => r.isActive).length ?? 0;
  return <ModalShell title="Imaging types & prices" eyebrow="RADIOLOGY SET-UP" onClose={onClose} className="rtypes">
    <div className="rtypes__body">
      {error ? <Alert tone="error">{error}</Alert> : null}
      <section className="rtypes__add">
        <h3>Add imaging type</h3>
        <form onSubmit={(event) => { event.preventDefault(); void run(() => radiologyApi.addModality({ modalityCode: form.code.trim(), modalityName: form.name.trim(), price: Number(form.price || 0), gstRate: Number(form.gst) || null })).then((done) => { if (done) setForm({ code: '', name: '', price: '', gst: '0' }); }); }}>
          <Input label="Code" required maxLength={40} value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value.toUpperCase() })} placeholder="e.g. XRAY" />
          <Input label="Name" required minLength={2} maxLength={180} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="e.g. Digital X-Ray" />
          <Input label="Price (₹)" type="number" min="0" step="1" value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} placeholder="0" />
          <Select label="GST %" value={form.gst} onChange={(event) => setForm({ ...form, gst: event.target.value })} options={GST_OPTIONS} />
          <Button type="submit" loading={busy} disabled={form.code.trim().length < 2 || form.name.trim().length < 2}>Add</Button>
        </form>
        <p className="rtypes__hint">Scans and X-rays done by the hospital are exempt from GST, so leave GST at 0% unless your accountant advises otherwise.</p>
      </section>

      <div className="rtypes__list-head"><h3>Imaging types</h3>{rows?.length ? <span>{inUse} in use{rows.length > inUse ? ` · ${rows.length - inUse} stopped` : ''}</span> : null}</div>
      {rows === null ? <p className="rtypes__muted">Loading…</p> : rows.length === 0 ? <p className="rtypes__muted">No imaging types yet. Add X-ray, Ultrasound (USG), CT, MRI and so on above.</p> : <div className="rtypes__table-wrap"><table className="rtypes__table">
        <thead><tr><th>Code</th><th>Imaging type</th><th className="num">Price</th><th>GST</th><th>Status</th><th /></tr></thead>
        <tbody>{rows.map((row) => {
          const edit = edits[row.id];
          return <tr key={row.id} className={row.isActive ? '' : 'is-off'}>
            <td className="rtypes__code">{row.modalityCode}</td>
            {edit ? <>
              <td><input aria-label="Name" value={edit.name} onChange={(event) => setEdits({ ...edits, [row.id]: { ...edit, name: event.target.value } })} /></td>
              <td className="num"><input aria-label="Price" type="number" min="0" value={edit.price} onChange={(event) => setEdits({ ...edits, [row.id]: { ...edit, price: event.target.value } })} /></td>
              <td><select aria-label="GST %" value={edit.gst} onChange={(event) => setEdits({ ...edits, [row.id]: { ...edit, gst: event.target.value } })}>{GST_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></td>
            </> : <>
              <td className="rtypes__name">{row.modalityName}</td>
              <td className="num">₹{Number(row.price).toLocaleString('en-IN')}</td>
              <td>{Number(row.gstRate) ? `${Number(row.gstRate)}%` : 'Exempt'}</td>
            </>}
            <td><span className={`rtypes__status ${row.isActive ? 'is-on' : ''}`}>{row.isActive ? 'In use' : 'Stopped'}</span></td>
            <td className="rtypes__actions">{edit
              ? <><Button size="sm" loading={busy} disabled={edit.name.trim().length < 2} onClick={() => void run(() => radiologyApi.updateModality(row.id, { modalityName: edit.name.trim(), price: Number(edit.price || 0), gstRate: Number(edit.gst) || null })).then((done) => { if (done) clearEdit(row.id); })}>Save</Button><Button size="sm" variant="ghost" onClick={() => clearEdit(row.id)}>Cancel</Button></>
              : <><Button size="sm" variant="secondary" onClick={() => setEdits({ ...edits, [row.id]: { name: row.modalityName, price: String(Number(row.price)), gst: String(Number(row.gstRate) || 0) } })}>Edit</Button><Button size="sm" variant="ghost" loading={busy} onClick={() => void run(() => radiologyApi.updateModality(row.id, { isActive: !row.isActive }))}>{row.isActive ? 'Stop using' : 'Use again'}</Button></>}</td>
          </tr>;
        })}</tbody>
      </table></div>}
    </div>
  </ModalShell>;
}
