import { api } from '../../lib/api';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../../components/ui/PageHeader';
import { getErrorMessage } from '../../lib/api';
import { hasPermission } from '../../lib/permissions';
import { useAuth } from '../auth/AuthContext';
import { patientsApi } from '../patients/patients.api';
import { appointmentsApi } from '../appointments/appointments.api';
import { billingApi } from '../billing/billing.api';
import { pharmacyApi } from '../pharmacy/pharmacy.api';
import { operationsApi } from '../operations/operations.api';
import type { Appointment, RegistrationSourceReport } from '../../types';
import type { CashierReport, ReceivablesReport } from '../billing/billing.api';
import type { InventoryWorklist } from '../pharmacy/pharmacy.api';
import type { OperationsDashboard } from '../operations/operations.api';
import { PHARMACY_BILLING } from '../../lib/features';
import { billKind } from '../billing/OpBillHistory';
import type { BillingInvoice } from '../billing/billing.api';
import { AdmissionRegister, OtRegister } from './Registers';
import { ReportBuilder } from './ReportBuilder';
import './ReportsPage.css';

const METHOD_NAME: Record<string, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', bank_transfer: 'Bank transfer', cheque: 'Cheque', credit: 'Credit', inpatient: 'Inpatient bill' };
const BUCKET_NAME: Record<string, string> = { undated: 'No due date', current: 'Not yet due', '1_30': '1–30 days overdue', '31_60': '31–60 days overdue', '61_90': '61–90 days overdue', '91_plus': 'Over 90 days overdue' };

type Activity = { consultations: { day: string; doctor: string; status: string; total: number }[]; pharmacy: { day: string; type: string; total: number; units: string }[] };

type Category = 'activity' | 'patients' | 'appointments' | 'billing' | 'pharmacy' | 'operations' | 'ot' | 'admissions' | 'builder';
const categories: Array<{ id: Category; label: string; permission: string }> = [
  { id: 'patients', label: 'Patients', permission: 'patients.registration_sources.manage' },
  { id: 'appointments', label: 'Appointments', permission: 'appointments.view' },
  { id: 'billing', label: 'Billing', permission: 'billing.view' },
  ...(PHARMACY_BILLING ? [{ id: 'pharmacy' as Category, label: 'Pharmacy', permission: 'pharmacy.inventory.view' }] : []),
  { id: 'activity', label: PHARMACY_BILLING ? 'Doctor & pharmacy activity' : 'Doctor activity', permission: 'operations.view' },
  { id: 'operations', label: 'Operations', permission: 'operations.view' },
  // Registers kept for inspections: printable on the letterhead.
  { id: 'ot', label: 'OT register', permission: 'surgery.view' },
  { id: 'admissions', label: 'Admission register', permission: 'inpatient.view' },
  // Build-your-own report: choose data, columns or group + totals, filters; save and export.
  { id: 'builder', label: 'Report builder', permission: 'operations.view' },
];
const today = () => new Date().toISOString().slice(0, 10);
const money = (value: string | number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(value) || 0);

export function ReportsPage() {
  const { user } = useAuth();
  const available = categories.filter((category) => hasPermission(user, category.permission));
  const [category, setCategory] = useState<Category>(available[0]?.id ?? 'patients');
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(false);
  // Category the loaded data belongs to; prevents rendering one tab's data with another tab's layout.
  const [dataCategory, setDataCategory] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [data, setData] = useState<RegistrationSourceReport | Appointment[] | { cashier: CashierReport; receivables: ReceivablesReport; invoices: BillingInvoice[] } | InventoryWorklist | OperationsDashboard | Activity | null>(null);

  useEffect(() => {
    if (!available.some((item) => item.id === category)) { setCategory(available[0]?.id ?? 'patients'); return; }
    if (from > to) { setError('The start date must be on or before the end date.'); setData(null); return; }
    let active = true;
    setLoading(true); setError(''); setData(null);
    const load = async () => {
      try {
        // The registers load their own lists (below).
        const result = category === 'ot' || category === 'admissions' || category === 'builder' ? ({} as never)
          : category === 'patients' ? await patientsApi.registrationSourceReport(from, to)
          : category === 'appointments' ? await appointmentsApi.list({ fromDate: from, toDate: to })
          : category === 'billing' ? await Promise.all([billingApi.cashierReport(from, to), billingApi.receivablesReport(1), billingApi.listInvoices().catch(() => [] as BillingInvoice[])]).then(([cashier, receivables, invoices]) => ({ cashier, receivables, invoices: invoices.filter((i) => { const d = (i.invoiceDate || '').slice(0, 10); return d >= from && d <= to && i.status !== 'cancelled'; }) }))
          : category === 'pharmacy' ? await pharmacyApi.inventoryWorklist(1, 20, '', null)
          : category === 'activity' ? (await api.get<{ data: Activity }>('/operations/activity', { params: { from, to } })).data.data
          : await operationsApi.getDashboard();
        if (active) { setData(result); setDataCategory(category); }
      } catch (cause) { if (active) setError(getErrorMessage(cause, 'Unable to load this report.')); }
      finally { if (active) setLoading(false); }
    };
    void load();
    return () => { active = false; };
  }, [category, from, to, revision, user]);

  return <div className="reports-page">
    <PageHeader title="Reports" subtitle="Patient activity, scheduling, revenue, stock and hospital operations." />
    {available.length === 0 ? <p role="alert">You do not have access to any report categories.</p> : <>
      <nav className="reports-tabs" aria-label="Report categories">{available.map((item) => <button type="button" key={item.id} aria-current={category === item.id ? 'page' : undefined} onClick={() => setCategory(item.id)}>{item.label}</button>)}</nav>
      {category !== 'builder' ? <div className="reports-toolbar">
        {(category === 'patients' || category === 'appointments' || category === 'billing' || category === 'activity' || category === 'ot' || category === 'admissions') && <><label>From <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label><label>To <input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label></>}
        <button type="button" className="reports-btn" onClick={() => setRevision((value) => value + 1)}>Refresh</button>
        {category === 'billing' && data && <button type="button" className="reports-btn is-primary" onClick={() => void billingApi.downloadCashierReport(from, to)}>Export cashier CSV</button>}
        {category === 'operations' && data && <button type="button" className="reports-btn is-primary" onClick={() => void operationsApi.downloadCsv()}>Export operations CSV</button>}
      </div> : null}
      {loading && <p role="status">Loading report…</p>}
      {error && <p className="reports-error" role="alert">{error}</p>}
      {!loading && data && dataCategory === category && category === 'patients' && (() => { const report = data as RegistrationSourceReport; return <section><h2>Registration sources</h2><div className="reports-stats"><article><span>Registrations</span><strong>{report.total}</strong></article><article><span>Unassigned source</span><strong>{report.unassigned}</strong></article></div><table><thead><tr><th>Source</th><th>Code</th><th>Status</th><th>Patients</th></tr></thead><tbody>{report.rows.map((row) => <tr key={row.sourceId ?? 'unassigned'}><td>{row.name}</td><td>{row.code ?? '—'}</td><td>{row.sourceId == null ? 'Unassigned' : row.isActive ? 'Active' : 'Retired'}</td><td>{row.count}</td></tr>)}</tbody></table></section>; })()}
      {!loading && data && dataCategory === category && category === 'appointments' && (() => { const rows = data as Appointment[]; const statuses = [...new Set(rows.map((row) => row.status))]; return <section><h2>Appointment activity</h2><div className="reports-stats"><article><span>Total appointments</span><strong>{rows.length}</strong></article>{statuses.map((status) => <article key={status}><span>{status.replaceAll('_', ' ')}</span><strong>{rows.filter((row) => row.status === status).length}</strong></article>)}</div><table><thead><tr><th>Date</th><th>Patient</th><th>Doctor</th><th>Department</th><th>Status</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td>{row.appointmentDate} {row.appointmentTime}</td><td>{row.patientName}</td><td>{row.doctorName ?? '—'}</td><td>{row.departmentName ?? '—'}</td><td>{row.status.replaceAll('_', ' ')}</td></tr>)}</tbody></table>{rows.length === 0 && <p>No appointments in this period.</p>}</section>; })()}
      {!loading && data && dataCategory === category && category === 'billing' && (() => {
        const { cashier, receivables, invoices } = data as { cashier: CashierReport; receivables: ReceivablesReport; invoices: BillingInvoice[] };
        const byKind = [...invoices.reduce((m, i) => { const k = billKind(i.notes); const r = m.get(k) ?? { kind: k, bills: 0, billed: 0, paid: 0, due: 0 }; r.bills += 1; r.billed += Number(i.totalAmount ?? 0); r.paid += Number(i.paidAmount ?? 0); r.due += Number(i.balanceAmount ?? 0); m.set(k, r); return m; }, new Map<string, { kind: string; bills: number; billed: number; paid: number; due: number }>()).values()].sort((a, b) => b.billed - a.billed);
        const sum = byKind.reduce((t, r) => ({ bills: t.bills + r.bills, billed: t.billed + r.billed, paid: t.paid + r.paid, due: t.due + r.due }), { bills: 0, billed: 0, paid: 0, due: 0 });
        return <section>
          <div className="reports-section-head"><h2>Revenue and receivables</h2><span>{from === to ? from : `${from} to ${to}`}</span></div>
          <div className="reports-stats">
            <article className="is-green"><span>Received</span><strong>{money(cashier.totals.received)}</strong></article>
            <article className="is-amber"><span>Refunded</span><strong>{money(cashier.totals.refunded)}</strong></article>
            <article className="is-teal"><span>Net collections</span><strong>{money(cashier.totals.net)}</strong></article>
            <article className="is-red"><span>Outstanding (all bills, as of {receivables.asOf})</span><strong>{money(receivables.totalOutstanding)}</strong></article>
          </div>
          <h3>Bills by type</h3>
          <table><thead><tr><th>Type</th><th className="num">Bills</th><th className="num">Billed</th><th className="num">Collected</th><th className="num">Balance due</th></tr></thead>
            <tbody>{byKind.map((r) => <tr key={r.kind}><td>{r.kind}</td><td className="num">{r.bills}</td><td className="num">{money(r.billed)}</td><td className="num">{money(r.paid)}</td><td className={`num${r.due > 0 ? ' is-due' : ''}`}>{money(r.due)}</td></tr>)}
              {byKind.length ? <tr className="reports-total"><td>Total</td><td className="num">{sum.bills}</td><td className="num">{money(sum.billed)}</td><td className="num">{money(sum.paid)}</td><td className="num">{money(sum.due)}</td></tr> : <tr><td colSpan={5}>No bills in this period.</td></tr>}</tbody></table>
          <h3>Collections by payment method</h3>
          <table><thead><tr><th>Method</th><th className="num">Payments</th><th className="num">Received</th><th className="num">Refunds</th><th className="num">Refunded</th><th className="num">Net</th></tr></thead>
            <tbody>{cashier.rows.map((row) => <tr key={row.method}><td>{METHOD_NAME[row.method] ?? row.method.replaceAll('_', ' ')}</td><td className="num">{row.paymentCount}</td><td className="num">{money(row.received)}</td><td className="num">{row.refundCount}</td><td className="num">{money(row.refunded)}</td><td className="num"><strong>{money(row.net)}</strong></td></tr>)}
              {cashier.rows.length ? <tr className="reports-total"><td>Total</td><td className="num">{cashier.rows.reduce((n, r) => n + r.paymentCount, 0)}</td><td className="num">{money(cashier.totals.received)}</td><td className="num">{cashier.rows.reduce((n, r) => n + r.refundCount, 0)}</td><td className="num">{money(cashier.totals.refunded)}</td><td className="num">{money(cashier.totals.net)}</td></tr> : <tr><td colSpan={6}>No payments in this period.</td></tr>}</tbody></table>
          <h3>Unpaid bills by age</h3>
          <table><thead><tr><th>Age</th><th className="num">Bills</th><th className="num">Amount</th></tr></thead>
            <tbody>{receivables.buckets.map((row) => <tr key={row.bucket}><td>{BUCKET_NAME[row.bucket] ?? row.bucket}</td><td className="num">{row.count}</td><td className="num">{money(row.amount)}</td></tr>)}</tbody></table>
          <Link className="reports-link" to="/billing">Open Billing &amp; Refunds →</Link>
        </section>; })()}
      {!loading && data && dataCategory === category && category === 'pharmacy' && (() => { const report = data as InventoryWorklist; return <section><h2>Inventory health</h2><p>Current stock snapshot</p><div className="reports-stats">{Object.entries(report.summary).map(([key, value]) => <article key={key}><span>{key.replaceAll(/([A-Z])/g, ' $1')}</span><strong>{value}</strong></article>)}</div><h3>Inventory batches</h3><table><thead><tr><th>Medication</th><th>Batch</th><th>Expiry</th><th>Units</th><th>Reorder level</th></tr></thead><tbody>{report.items.map((row) => <tr key={row.id}><td>{row.medicationName}</td><td>{row.batchNumber}</td><td>{row.expiryDate}</td><td>{row.quantity}</td><td>{row.reorderLevel}</td></tr>)}</tbody></table><p>Showing {report.items.length} of {report.total} batches. <Link to="/pharmacy">Open full inventory</Link></p></section>; })()}
      {!loading && data && dataCategory === category && category === 'activity' && (() => {
        const activity = data as Activity;
        return <section>
          <h2>Consultations by doctor</h2>
          {activity.consultations.length ? <table>
            <thead><tr><th>Date</th><th>Doctor</th><th>Status</th><th>Consultations</th></tr></thead>
            <tbody>{activity.consultations.map((row, index) => <tr key={index}>
              <td>{row.day}</td><td>{row.doctor}</td><td>{row.status}</td><td>{row.total}</td>
            </tr>)}</tbody>
          </table> : <p>No consultations in this period.</p>}
          <h2>Pharmacy stock activity</h2>
          {activity.pharmacy.length ? <table>
            <thead><tr><th>Date</th><th>Movement type</th><th>Transactions</th><th>Units moved</th></tr></thead>
            <tbody>{activity.pharmacy.map((row) => <tr key={row.day + row.type}>
              <td>{row.day}</td><td>{row.type}</td><td>{row.total}</td><td>{row.units}</td>
            </tr>)}</tbody>
          </table> : <p>No stock activity in this period.</p>}
        </section>;
      })()}
      {!loading && dataCategory === category && category === 'ot' ? <OtRegister key={`${from}-${to}-${revision}`} from={from} to={to} /> : null}
      {category === 'builder' ? <ReportBuilder /> : null}
      {!loading && dataCategory === category && category === 'admissions' ? <AdmissionRegister key={`${from}-${to}-${revision}`} from={from} to={to} /> : null}
      {!loading && data && dataCategory === category && category === 'operations' && (() => { const report = data as OperationsDashboard; return <section><h2>Operational snapshot</h2><p>{report.generatedAt ? `Updated ${new Date(report.generatedAt).toLocaleString()}` : 'Current dashboard'}</p><div className="reports-stats">{Object.entries(report.kpis).map(([key, value]) => <article key={key}><span>{key.replaceAll(/([A-Z])/g, ' $1')}</span><strong>{key === 'billingOutstanding' ? money(value) : value}</strong></article>)}</div><h3>Alerts</h3>{report.alerts.length ? <ul>{report.alerts.map((alert) => <li key={alert.id}><strong>{alert.title}</strong> — {alert.detail ?? alert.severity}</li>)}</ul> : <p>No active alerts.</p>}<Link to="/operations">Open operations dashboard</Link></section>; })()}
    </>}
  </div>;
}

export default ReportsPage;
