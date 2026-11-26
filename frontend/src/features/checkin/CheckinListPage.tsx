import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Table, dateSorts, type TableSort } from '../../components/ui/Table';
/** Newest check-in on top by default; "Token order" for calling patients in turn. */
const OPD_SORTS: TableSort<OpCheckinVisit>[] = [
  ...dateSorts<OpCheckinVisit>((row) => row.checkedInAt),
  { key: 'token', label: 'Token order', compare: (a, b) => (a.tokenNumber ?? 1e9) - (b.tokenNumber ?? 1e9) || new Date(a.checkedInAt).getTime() - new Date(b.checkedInAt).getTime() },
];
import { getErrorMessage } from '../../lib/api';
import { hasPermission } from '../../lib/permissions';
import type { OpCheckinVisit } from '../../types';
import { useAuth } from '../auth/AuthContext';
import { billingApi, type BillingInvoice } from '../billing/billing.api';
import { PatientBillPanel } from '../billing/PatientBillPanel';
import { OpBillHistory } from '../billing/OpBillHistory';
import '../medicines/MedicinesPage.css';
import '../billing/BillingDashboardPage.css';
import { doctorsApi, type ConsultantOption } from '../doctors/doctors.api';
import { checkinApi } from './checkin.api';
import './CheckinPage.css';
import { useNewDay } from '../../hooks/useNewDay';

function todayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Today's visits show just the time; older ones add the date. */
function formatTime(value: string | null | undefined) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const time = date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  return date.toDateString() === new Date().toDateString() ? time : `${date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}, ${time}`;
}

function money(value: number | null | undefined) {
  if (value == null || Number.isNaN(Number(value))) return '₹ 0.00';
  return `₹ ${Number(value).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function CheckinListPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const canSeeBills = hasPermission(user, 'billing.view');
  const [view, setView] = useState<'queue' | 'history'>('queue');
  const [rows, setRows] = useState<OpCheckinVisit[]>([]);
  const [doctors, setDoctors] = useState<ConsultantOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [fromDate, setFromDate] = useState(todayIso());
  const [toDate, setToDate] = useState(todayIso());
  // The queue starts fresh each day: at midnight a screen showing "today" moves to the new day by itself.
  // A date range someone picked on purpose (e.g. last week) is left as it is.
  useNewDay((newDay, previousDay) => {
    if (fromDate === previousDay && toDate === previousDay) { setFromDate(newDay); setToDate(newDay); }
  });
  const [doctorId, setDoctorId] = useState('');
  const [status, setStatus] = useState<'all' | 'inside' | 'waiting' | 'consulting' | 'done'>('all');
  const [notice, setNotice] = useState('');
  const [billPicker, setBillPicker] = useState<{ patientName: string; invoices: BillingInvoice[] } | null>(null);
  const [selectedInvoice, setSelectedInvoice] = useState<BillingInvoice | null>(null);
  const [billLoadingId, setBillLoadingId] = useState<number | null>(null);

  useEffect(() => {
    const message = (location.state as { notice?: string } | null)?.notice;
    if (!message) return;
    setNotice(message);
    navigate(location.pathname, { replace: true, state: null });
  }, [location.pathname, location.state, navigate]);

  const canCheckin = hasPermission(user, 'visits.checkin');
  const canOpenChart = hasPermission(user, 'clinical.view') && hasPermission(user, 'patients.view');
  const canBill = hasPermission(user, 'billing.create');
  const canPrintBill = hasPermission(user, 'billing.view');

  const openBills = async (row: OpCheckinVisit) => {
    setBillLoadingId(row.id);
    setError('');
    try {
      const invoices = await billingApi.listInvoices(row.patientId);
      setBillPicker({ patientName: row.patientName || 'Patient', invoices });
    } catch (err) {
      setError(getErrorMessage(err, 'Unable to load patient bills'));
    } finally {
      setBillLoadingId(null);
    }
  };

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      if (fromDate && toDate && fromDate > toDate) {
        setError('From date cannot be after To date.');
        setRows([]);
        return;
      }
      setRows(
        await checkinApi.list({
          fromDate: fromDate || undefined,
          toDate: toDate || undefined,
          doctorId: doctorId ? Number(doctorId) : undefined,
          status: status === 'all' ? undefined : status,
        }),
      );
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to load check-in list'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    doctorsApi
      .consultants()
      .then(setDoctors)
      .catch(() => setDoctors([]));
  }, []);

  useEffect(() => {
    void load();
  }, [fromDate, toDate, doctorId, status]);

  const columns = useMemo(
    () => [
      {
        key: 'token',
        header: 'Token',
        render: (row: OpCheckinVisit) => <span className="checkin-token">{row.tokenNumber ?? '—'}</span>,
      },
      {
        key: 'patient',
        header: 'Patient',
        render: (row: OpCheckinVisit) => (
          <div className="opd-cell">
            <strong>{row.patientName || '—'}</strong>
            {row.patientMobile ? <span>{row.patientMobile}</span> : null}
          </div>
        ),
      },
      {
        key: 'uhid',
        header: 'UHID',
        // UHID opens the patient's record (for staff who can view patients).
        render: (row: OpCheckinVisit) => row.patientMrdNumber && hasPermission(user, 'patients.view')
          ? <Link className="opd-uhid opd-uhid--link" to={`/patients/${row.patientId}`} title="Open patient record">{row.patientMrdNumber}</Link>
          : <span className="opd-uhid">{row.patientMrdNumber || '—'}</span>,
      },
      {
        key: 'doctor',
        header: 'Doctor',
        render: (row: OpCheckinVisit) => (
          <div className="opd-cell">
            <strong>{row.doctorName || '—'}</strong>
          </div>
        ),
      },
      {
        key: 'time',
        header: 'Time',
        render: (row: OpCheckinVisit) => (
          <div className="opd-cell">
            <strong>{formatTime(row.checkedInAt)}</strong>
          </div>
        ),
      },
      {
        key: 'status',
        header: 'Status',
        render: (row: OpCheckinVisit) => {
          const state = row.visitState === 'done' ? 'done' : row.status === 'consulting' ? 'consulting' : 'waiting';
          return <span className={`opd-status opd-status--${state}`}>{state === 'done' ? 'Done' : state === 'consulting' ? 'With doctor' : 'Waiting'}</span>;
        },
      },
      {
        key: 'bill',
        header: 'Bill',
        render: (row: OpCheckinVisit) => {
          const billed = Number(row.billAmount ?? 0) > 0;
          return (
            <span className={billed ? 'opd-bill__amount' : 'opd-bill__none'}>{billed ? money(row.billAmount) : 'Not billed'}</span>
          );
        },
      },
      {
        key: 'actions',
        header: '',
        render: (row: OpCheckinVisit) => (
          <div className="opd-actions">
            {canBill ? <Button size="sm" variant={Number(row.billAmount ?? 0) > 0 ? 'secondary' : 'primary'} onClick={() => navigate(`/checkin/${row.id}/bill`, { state: { visit: row } })}>{Number(row.billAmount ?? 0) > 0 ? 'Add bill' : 'Bill'}</Button> : null}
            {canPrintBill && Number(row.billAmount ?? 0) > 0 ? <Button size="sm" variant="secondary" loading={billLoadingId === row.id} onClick={() => void openBills(row)}>Print</Button> : null}
            {canOpenChart && row.status === 'consulting' ? <Button size="sm" variant="ghost" onClick={() => navigate(`/patients/${row.patientId}?visitId=${row.id}`)}>Chart</Button> : null}
            {row.nextAppointmentAt ? <small className="opd-followup">Follow-up {row.nextAppointmentAt}</small> : null}
          </div>
        ),
      },
    ],
    [billLoadingId, canBill, canPrintBill, canOpenChart, navigate],
  );

  return (
    <div className="checkin-page">
      <h1 className="checkin-sr-only">Check-in</h1>

      {error ? <Alert tone="error">{error}</Alert> : null}
      {notice ? <Alert tone="success">{notice}</Alert> : null}

      {/* OPD queue, or the history of every bill made (who came, what for, how much, paid or due). */}
      {canSeeBills ? <div className="catalog-tabs" role="tablist" aria-label="OPD">
        <button type="button" role="tab" aria-selected={view === 'queue'} className={view === 'queue' ? 'is-active' : ''} onClick={() => setView('queue')}>OPD queue</button>
        <button type="button" role="tab" aria-selected={view === 'history'} className={view === 'history' ? 'is-active' : ''} onClick={() => setView('history')}>Bill history</button>
      </div> : null}
      {view === 'history' && canSeeBills ? <OpBillHistory /> : <>
      <div className="checkin-list-filters">
        <Input
          label="From date"
          type="date"
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
        />
        <Input
          label="To date"
          type="date"
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
        />
        <Select
          label="Doctor"
          value={doctorId}
          onChange={(e) => setDoctorId(e.target.value)}
          options={[
            { value: '', label: 'All doctors' },
            ...doctors.map((row) => ({ value: String(row.id), label: row.name })),
          ]}
        />
        <Select
          label="Status"
          value={status}
          onChange={(e) => setStatus(e.target.value as 'all' | 'inside' | 'waiting' | 'consulting' | 'done')}
          options={[
            { value: 'all', label: 'All' },
            { value: 'inside', label: 'Inside' },
            { value: 'waiting', label: 'Waiting by token' },
            { value: 'consulting', label: 'In consultation' },
            { value: 'done', label: 'Done' },
          ]}
        />
        <div className="checkin-list-filters__actions">
            {hasPermission(user, 'visits.consult') || hasPermission(user, 'visits.view') ? (
              <Button size="sm" variant="secondary" onClick={() => navigate('/op-queue')}>
                Doctor queue
              </Button>
            ) : null}
            {canCheckin ? (
              <Button size="sm" onClick={() => navigate('/checkin/new')}>
                Create New
              </Button>
            ) : null}
        </div>
      </div>

      <div className="checkin-list-table appointments-table-panel">
        <Table
          columns={columns}
          rows={rows}
          sortOptions={OPD_SORTS}
          rowKey={(row) => row.id}
          showIndex={false}
          loading={loading}
          onRefresh={() => void load()}
          searchLabel="Patient"
          searchPlaceholder="Name, UHID, OP no, mobile..."
          searchText={(row) =>
            [
              row.patientName,
              row.patientMrdNumber,
              row.patientMobile,
              row.opNumber,
              row.visitNumber,
              row.doctorName,
              row.tokenNumber,
              row.visitState,
            ]
              .filter(Boolean)
              .join(' ')
          }
          emptyMessage="No check-ins for the selected filters."
        />
      </div>

      {billPicker ? (
        <div className="billing-modal-backdrop" role="presentation" onClick={() => setBillPicker(null)}>
          <section className="billing-modal" role="dialog" aria-modal="true" aria-labelledby="checkin-bills-title"
            onClick={(event) => event.stopPropagation()}>
            <h2 id="checkin-bills-title">Bills for {billPicker.patientName}</h2>
            {billPicker.invoices.length ? (
              <div className="checkin-bill-picker__list">
                {billPicker.invoices.map((invoice) => (
                  <button key={invoice.id} type="button" className="checkin-bill-picker__item"
                    onClick={() => { setSelectedInvoice(invoice); setBillPicker(null); }}>
                    <span>{invoice.invoiceNumber} · {invoice.invoiceDate ? new Date(invoice.invoiceDate).toLocaleDateString('en-IN') : 'Date unavailable'}</span>
                    <strong>{money(invoice.totalAmount)}</strong>
                  </button>
                ))}
              </div>
            ) : <p>No bills found for this patient.</p>}
            <div className="billing-modal__footer"><Button variant="secondary" onClick={() => setBillPicker(null)}>Close</Button></div>
          </section>
        </div>
      ) : null}
      {selectedInvoice ? <PatientBillPanel invoice={selectedInvoice} onClose={() => setSelectedInvoice(null)} /> : null}

      </>}
    </div>
  );
}

export default CheckinListPage;
