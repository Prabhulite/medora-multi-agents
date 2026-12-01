import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { PageHeader } from '../../components/ui/PageHeader';
import { Select } from '../../components/ui/Select';
import { Table } from '../../components/ui/Table';
import { getErrorMessage } from '../../lib/api';
import { hasPermission } from '../../lib/permissions';
import type { OpCheckinVisit } from '../../types';
import { useAuth } from '../auth/AuthContext';
import { billingApi, type BillingInvoice } from '../billing/billing.api';
import { PatientBillPanel } from '../billing/PatientBillPanel';
import '../billing/BillingDashboardPage.css';
import { doctorsApi, type ConsultantOption } from '../doctors/doctors.api';
import { checkinApi } from './checkin.api';
import './CheckinPage.css';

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
  const [rows, setRows] = useState<OpCheckinVisit[]>([]);
  const [doctors, setDoctors] = useState<ConsultantOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [fromDate, setFromDate] = useState(todayIso());
  const [toDate, setToDate] = useState(todayIso());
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
            <span>UHID {row.patientMrdNumber || '—'}{row.patientMobile ? ` · ${row.patientMobile}` : ''}</span>
          </div>
        ),
      },
      {
        key: 'doctor',
        header: 'Doctor',
        render: (row: OpCheckinVisit) => (
          <div className="opd-cell">
            <strong>{row.doctorName || '—'}</strong>
            {row.doctorQualification || row.departmentName ? <span>{row.doctorQualification || row.departmentName}</span> : null}
          </div>
        ),
      },
      {
        key: 'time',
        header: 'Time',
        render: (row: OpCheckinVisit) => (
          <div className="opd-cell">
            <strong>In {formatTime(row.checkedInAt)}</strong>
            <span>{row.checkedOutAt ? `Out ${formatTime(row.checkedOutAt)} · ${row.visitDuration}` : row.visitDuration}</span>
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
            <div className="opd-bill">
              <span className={billed ? 'opd-bill__amount' : 'opd-bill__none'}>{billed ? money(row.billAmount) : 'Not billed'}</span>
              <div className="opd-links">
                {canBill ? <button type="button" onClick={() => navigate(`/checkin/${row.id}/bill`, { state: { visit: row } })}>{billed ? 'Add bill' : 'Bill'}</button> : null}
                {canPrintBill && billed ? <button type="button" disabled={billLoadingId === row.id} onClick={() => void openBills(row)}>{billLoadingId === row.id ? 'Loading…' : 'Print'}</button> : null}
              </div>
            </div>
          );
        },
      },
      {
        key: 'actions',
        header: '',
        render: (row: OpCheckinVisit) => (
          <div className="opd-links">
            {canOpenChart && row.status === 'consulting' ? <button type="button" onClick={() => navigate(`/patients/${row.patientId}?visitId=${row.id}`)}>Chart</button> : null}
            <button type="button" onClick={() => navigate('/appointments/new')}>Follow-up</button>
            {row.nextAppointmentAt ? <small>{row.nextAppointmentAt}</small> : null}
          </div>
        ),
      },
    ],
    [billLoadingId, canBill, canPrintBill, canOpenChart, navigate],
  );

  return (
    <div className="checkin-page">
      <PageHeader
        title="Check-in"
        subtitle="Track today's OP check-ins, tokens, and check-outs."
        actions={
          <>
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
          </>
        }
      />

      {error ? <Alert tone="error">{error}</Alert> : null}
      {notice ? <Alert tone="success">{notice}</Alert> : null}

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
      </div>

      <div className="checkin-list-table appointments-table-panel">
        <Table
          columns={columns}
          rows={rows}
          rowKey={(row) => row.id}
          showIndex={false}
          loading={loading}
          onRefresh={() => void load()}
          searchPlaceholder="Search name, UHID, OP no, mobile..."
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

    </div>
  );
}

export default CheckinListPage;
