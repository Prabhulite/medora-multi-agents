import { useEffect, useMemo, useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Table, dateSorts, type TableColumn, type TableSort } from '../../components/ui/Table';
import { getErrorMessage } from '../../lib/api';
import { billingApi, type BillingInvoice } from './billing.api';
import { PatientBillPanel } from './PatientBillPanel';
import { CollectPaymentPanel } from './CollectPaymentPanel';
import './OpBillHistory.css';

const inr = (v: number) => `₹ ${v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const showDateTime = (v?: string | null) => (v ? new Date(v).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

/** What a bill was for, read from how it was made (OP bill, Lab bill, Surgery bill…). */
export function billKind(notes?: string | null) {
  const n = notes || '';
  if (n.startsWith('Laboratory bill')) return 'Lab';
  if (n.startsWith('Radiology bill')) return 'Imaging';
  if (n.startsWith('Surgery advance')) return 'Surgery advance';
  if (n.startsWith('Surgery bill')) return 'Surgery';
  if (n.startsWith('Emergency bill')) return 'Emergency';
  if (n.startsWith('Vaccination')) return 'Vaccination';
  if (n.startsWith('Pharmacy bill')) return 'Pharmacy';
  if (/inpatient|IP\/\d|BHT/i.test(n)) return 'Inpatient';
  return 'OP';
}

const SORTS: TableSort<BillingInvoice>[] = [
  ...dateSorts<BillingInvoice>((r) => r.invoiceDate),
  { key: 'amount', label: 'Highest amount', compare: (a, b) => Number(b.totalAmount ?? 0) - Number(a.totalAmount ?? 0) },
  { key: 'due', label: 'Balance due first', compare: (a, b) => Number(b.balanceAmount ?? 0) - Number(a.balanceAmount ?? 0) },
];

/** Every bill made at the desk, with who came, what it was for, how much and whether it is paid. Print any again. */
export function OpBillHistory() {
  const [invoices, setInvoices] = useState<BillingInvoice[] | null>(null);
  const [error, setError] = useState('');
  const [from, setFrom] = useState(() => ymd(new Date()));
  const [to, setTo] = useState(() => ymd(new Date()));
  const [kind, setKind] = useState('');
  const [printing, setPrinting] = useState<BillingInvoice | null>(null);
  const [collecting, setCollecting] = useState<BillingInvoice | null>(null);

  const load = () => billingApi.listInvoices().then((rows) => { setInvoices(rows); setError(''); }).catch((err) => setError(getErrorMessage(err, 'Unable to load bills')));
  useEffect(() => { void load(); }, []);

  const rows = useMemo(() => (invoices ?? []).filter((i) => {
    const day = i.invoiceDate ? ymd(new Date(i.invoiceDate)) : '';
    return (!from || day >= from) && (!to || day <= to) && (!kind || billKind(i.notes) === kind) && i.status !== 'cancelled';
  }), [invoices, from, to, kind]);
  const totals = rows.reduce((t, i) => ({ billed: t.billed + Number(i.totalAmount ?? 0), paid: t.paid + Number(i.paidAmount ?? 0), due: t.due + Number(i.balanceAmount ?? 0) }), { billed: 0, paid: 0, due: 0 });
  const patients = new Set(rows.map((i) => i.patientId)).size;
  const kinds = [...new Set((invoices ?? []).map((i) => billKind(i.notes)))].sort();

  const columns: TableColumn<BillingInvoice>[] = [
    { key: 'date', header: 'Date & time', render: (i) => showDateTime(i.invoiceDate) },
    { key: 'bill', header: 'Bill no', render: (i) => <strong>{i.invoiceNumber}</strong> },
    { key: 'patient', header: 'Patient', render: (i) => <div><strong>{i.patientName || '—'}</strong><div className="ui-table__cell-sub">UHID {i.patientMrdNumber || '—'}</div></div> },
    { key: 'kind', header: 'For', render: (i) => <span className={`obh-kind is-${billKind(i.notes).toLowerCase().replace(/\s+/g, '-')}`}>{billKind(i.notes)}</span> },
    { key: 'items', header: 'Items', render: (i) => <span className="obh-items" title={(i.items ?? []).map((x) => x.description).join(', ')}>{(i.items ?? []).slice(0, 2).map((x) => x.description).join(', ')}{(i.items?.length ?? 0) > 2 ? ` +${(i.items?.length ?? 0) - 2} more` : ''}</span> },
    { key: 'total', header: 'Total', render: (i) => <span className="obh-num">{inr(Number(i.totalAmount ?? 0))}</span> },
    { key: 'paid', header: 'Paid', render: (i) => <span className="obh-num">{inr(Number(i.paidAmount ?? 0))}</span> },
    { key: 'status', header: 'Status', render: (i) => Number(i.balanceAmount ?? 0) > 0 ? <span className="obh-status is-due">Due {inr(Number(i.balanceAmount))}</span> : <span className="obh-status is-paid">Paid</span> },
    { key: 'print', header: '', render: (i) => <div className="obh-actions">{Number(i.balanceAmount ?? 0) > 0 ? <Button size="sm" onClick={() => setCollecting(i)}>Collect</Button> : null}<Button size="sm" variant="secondary" onClick={() => setPrinting(i)}>Print</Button></div> },
  ];

  return <div className="obh">
    <div className="obh__filters">
      <label>From<input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></label>
      <label>To<input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></label>
      <label>Bill type<select value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All</option>{kinds.map((k) => <option key={k} value={k}>{k}</option>)}</select></label>
      <div className="obh__quick">
        <button type="button" onClick={() => { const d = ymd(new Date()); setFrom(d); setTo(d); }}>Today</button>
        <button type="button" onClick={() => { const d = new Date(); d.setDate(d.getDate() - 6); setFrom(ymd(d)); setTo(ymd(new Date())); }}>Last 7 days</button>
        <button type="button" onClick={() => { const d = new Date(); setFrom(ymd(new Date(d.getFullYear(), d.getMonth(), 1))); setTo(ymd(d)); }}>This month</button>
      </div>
    </div>
    {error ? <Alert tone="error">{error}</Alert> : null}
    <div className="obh__summary">
      <div><span>Bills</span><strong>{rows.length}</strong></div>
      <div><span>Patients</span><strong>{patients}</strong></div>
      <div><span>Billed</span><strong>{inr(totals.billed)}</strong></div>
      <div className="is-paid"><span>Collected</span><strong>{inr(totals.paid)}</strong></div>
      <div className={totals.due > 0 ? 'is-due' : ''}><span>Balance due</span><strong>{inr(totals.due)}</strong></div>
    </div>
    <Table columns={columns} rows={rows} sortOptions={SORTS} loading={invoices === null && !error} rowKey={(i) => i.id} onRefresh={() => void load()}
      searchLabel="Search" searchPlaceholder="Patient, UHID, bill no or item" emptyMessage="No bills in this period."
      searchText={(i) => `${i.patientName ?? ''} ${i.patientMrdNumber ?? ''} ${i.invoiceNumber} ${(i.items ?? []).map((x) => x.description).join(' ')}`} />
    {printing ? <PatientBillPanel invoice={printing} onClose={() => setPrinting(null)} autoPrint /> : null}
    {collecting ? <CollectPaymentPanel invoiceId={collecting.id} invoiceNumber={collecting.invoiceNumber} patientId={collecting.patientId} patientName={collecting.patientName || ''} balance={Number(collecting.balanceAmount ?? 0)} onClose={() => { setCollecting(null); void load(); }} onDone={() => { setCollecting(null); void load(); }} /> : null}
  </div>;
}
