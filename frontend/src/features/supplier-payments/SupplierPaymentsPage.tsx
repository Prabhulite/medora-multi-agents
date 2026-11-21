import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { PageHeader } from '../../components/ui/PageHeader';
import { getErrorMessage } from '../../lib/api';
import { hasPermission } from '../../lib/permissions';
import { useAuth } from '../auth/AuthContext';
import {
  supplierPaymentsApi, type DueInvoice, type DuesReport, type PaymentMethod, type PaymentsReport, type StatusSummaryRow, type SupplierOption, type Voucher, type VoucherDetail, type VoucherStatus,
} from './supplier-payments.api';
import { ChequeSheet, VoucherSheet } from './VoucherPrint';
import './SupplierPaymentsPage.css';

type Tab = 'dues' | 'vouchers' | 'approvals' | 'settled' | 'reports';
type PrintTarget = 'voucher' | 'cheque' | 'dues' | 'payments' | null;
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => iso(new Date());
const monthStart = () => { const d = new Date(); return iso(new Date(d.getFullYear(), d.getMonth(), 1)); };
const statusTone: Record<VoucherStatus, 'neutral' | 'info' | 'success' | 'danger' | 'warning'> = { draft: 'neutral', approved: 'info', settled: 'success', rejected: 'danger', cancelled: 'warning' };
const methodLabel: Record<string, string> = { cash: 'Cash', cheque: 'Cheque', bank_transfer: 'Bank transfer', card: 'Card', upi: 'UPI', other: 'Other' };
const blankPayment = { paymentMethod: 'cheque' as PaymentMethod, chequeNumber: '', chequeDate: '', bankName: '', bankReference: '', payeeName: '', acPayeeOnly: true };
type PaymentForm = typeof blankPayment;
const paymentPayload = (p: PaymentForm) => ({
  paymentMethod: p.paymentMethod,
  chequeNumber: p.paymentMethod === 'cheque' ? p.chequeNumber.trim() || null : null,
  chequeDate: p.paymentMethod === 'cheque' ? p.chequeDate || null : null,
  bankName: p.bankName.trim() || null, bankReference: p.bankReference.trim() || null, payeeName: p.payeeName.trim() || null, acPayeeOnly: p.acPayeeOnly,
});

function PaymentFields({ value, onChange }: { value: PaymentForm; onChange: (v: PaymentForm) => void }) {
  return <>
    <label>Payment method<select value={value.paymentMethod} onChange={(e) => onChange({ ...value, paymentMethod: e.target.value as PaymentMethod })}><option value="cheque">Cheque</option><option value="bank_transfer">Bank transfer</option><option value="cash">Cash</option></select></label>
    {value.paymentMethod === 'cheque' && <><label>Cheque number<input required maxLength={40} value={value.chequeNumber} onChange={(e) => onChange({ ...value, chequeNumber: e.target.value })} /></label><label>Cheque date<input type="date" required value={value.chequeDate} onChange={(e) => onChange({ ...value, chequeDate: e.target.value })} /></label></>}
    {value.paymentMethod !== 'cash' && <label>Bank<input required={value.paymentMethod === 'cheque'} maxLength={120} value={value.bankName} onChange={(e) => onChange({ ...value, bankName: e.target.value })} /></label>}
    {value.paymentMethod === 'bank_transfer' && <label>Transfer reference<input maxLength={120} value={value.bankReference} onChange={(e) => onChange({ ...value, bankReference: e.target.value })} /></label>}
    <label>Payee name (if different)<input maxLength={180} value={value.payeeName} onChange={(e) => onChange({ ...value, payeeName: e.target.value })} /></label>
    {value.paymentMethod === 'cheque' && <label className="spay-check"><input type="checkbox" checked={value.acPayeeOnly} onChange={(e) => onChange({ ...value, acPayeeOnly: e.target.checked })} /> A/C payee only</label>}
  </>;
}

export function SupplierPaymentsPage() {
  const { user } = useAuth();
  const canPrepare = hasPermission(user, 'supplier_payments.prepare');
  const canApprove = hasPermission(user, 'supplier_payments.approve');
  const canSettle = hasPermission(user, 'supplier_payments.settle');
  const [tab, setTab] = useState<Tab>('dues');
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [printTarget, setPrintTarget] = useState<PrintTarget>(null);

  // Dues
  const [duesFilter, setDuesFilter] = useState({ supplierId: '', asOf: today() });
  const [dues, setDues] = useState<DuesReport | null>(null);
  const [duesLoading, setDuesLoading] = useState(false);
  const [duesSupplier, setDuesSupplier] = useState<number | null>(null);

  // Vouchers
  const [filters, setFilters] = useState({ status: '' as '' | VoucherStatus, supplierId: '', search: '', from: '', to: '' });
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [selected, setSelected] = useState<VoucherDetail | null>(null);

  // Prepare form
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [header, setHeader] = useState({ supplierId: '', voucherDate: today(), notes: '' });
  const [payment, setPayment] = useState<PaymentForm>(blankPayment);
  const [openInvoices, setOpenInvoices] = useState<DueInvoice[]>([]);
  const [allocations, setAllocations] = useState<Record<number, string>>({});

  // Workflow
  const [approveComments, setApproveComments] = useState('');
  const [settle, setSettle] = useState({ paidOn: today(), comments: '' });
  const [settlePayment, setSettlePayment] = useState<PaymentForm>(blankPayment);
  const [reasonDialog, setReasonDialog] = useState<{ kind: 'cancel' | 'reject'; reason: string } | null>(null);
  const [confirmSettle, setConfirmSettle] = useState(false);

  // Reports
  const [range, setRange] = useState({ from: monthStart(), to: today(), supplierId: '' });
  const [summary, setSummary] = useState<StatusSummaryRow[] | null>(null);
  const [paymentsReport, setPaymentsReport] = useState<PaymentsReport | null>(null);
  const [reportLoading, setReportLoading] = useState(false);

  const fail = (e: unknown, fallback: string) => setError(getErrorMessage(e, fallback));
  const loadDues = useCallback(async () => {
    setDuesLoading(true); setError('');
    try { setDues(await supplierPaymentsApi.dues({ supplierId: duesFilter.supplierId ? Number(duesFilter.supplierId) : undefined, asOf: duesFilter.asOf || undefined })); } catch (e) { fail(e, 'Unable to load supplier dues'); } finally { setDuesLoading(false); }
  }, [duesFilter]);
  const tabStatus: Partial<Record<Tab, VoucherStatus>> = { approvals: 'draft', settled: 'approved' };
  const loadVouchers = useCallback(async (status?: VoucherStatus) => {
    setListLoading(true); setError('');
    try {
      setVouchers(await supplierPaymentsApi.list({ status: status ?? (filters.status || undefined), supplierId: filters.supplierId ? Number(filters.supplierId) : undefined, search: filters.search.trim() || undefined, from: filters.from || undefined, to: filters.to || undefined }));
    } catch (e) { fail(e, 'Unable to load vouchers'); } finally { setListLoading(false); }
  }, [filters]);
  const [settledList, setSettledList] = useState<Voucher[]>([]);
  const loadSettled = useCallback(async () => { try { setSettledList(await supplierPaymentsApi.list({ status: 'settled' })); } catch (e) { fail(e, 'Unable to load settled vouchers'); } }, []);
  const loadReports = useCallback(async () => {
    setReportLoading(true); setError('');
    try {
      const [s, p] = await Promise.all([supplierPaymentsApi.statusSummary({ from: range.from, to: range.to }), supplierPaymentsApi.payments({ from: range.from, to: range.to, supplierId: range.supplierId ? Number(range.supplierId) : undefined })]);
      setSummary(s); setPaymentsReport(p);
    } catch (e) { fail(e, 'Unable to load reports'); } finally { setReportLoading(false); }
  }, [range]);

  useEffect(() => { void supplierPaymentsApi.suppliers().then(setSuppliers).catch((e) => fail(e, 'Unable to load suppliers')); }, []);
  useEffect(() => {
    setSelected(null);
    if (tab === 'dues') void loadDues();
    else if (tab === 'vouchers') void loadVouchers();
    else if (tab === 'approvals' || tab === 'settled') { void loadVouchers(tabStatus[tab]); if (tab === 'settled') void loadSettled(); }
    else void loadReports();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);
  useEffect(() => {
    const reset = () => setPrintTarget(null);
    window.addEventListener('afterprint', reset);
    return () => window.removeEventListener('afterprint', reset);
  }, []);
  const print = (target: PrintTarget) => { setPrintTarget(target); window.setTimeout(() => window.print(), 50); };

  const refreshCurrent = async (id?: number) => {
    if (tab === 'approvals' || tab === 'settled') { await loadVouchers(tabStatus[tab]); if (tab === 'settled') await loadSettled(); } else await loadVouchers();
    if (id) setSelected(await supplierPaymentsApi.get(id));
  };
  const openVoucher = async (id: number) => {
    setError(''); setNotice('');
    try {
      const v = await supplierPaymentsApi.get(id);
      setSelected(v); setApproveComments('');
      setSettle({ paidOn: today(), comments: '' });
      setSettlePayment({ paymentMethod: v.paymentMethod, chequeNumber: v.chequeNumber || '', chequeDate: v.chequeDate || '', bankName: v.bankName || '', bankReference: v.bankReference || '', payeeName: v.payeeName || '', acPayeeOnly: v.acPayeeOnly });
    } catch (e) { fail(e, 'Unable to load voucher'); }
  };

  const loadOpenInvoices = async (supplierId: string, keep: Record<number, string> = {}, excludeVoucher?: VoucherDetail) => {
    setOpenInvoices([]); setAllocations(keep);
    if (!supplierId) return;
    try {
      const report = await supplierPaymentsApi.dues({ supplierId: Number(supplierId) });
      // When editing, this voucher's own lines are counted as reserved; add them back so they stay selectable.
      const own = new Map((excludeVoucher?.lines ?? []).map((l) => [l.supplierInvoiceId, l]));
      const rows = report.invoices.map((inv) => own.has(inv.id) ? { ...inv, reserved: Math.max(0, inv.reserved - own.get(inv.id)!.amount), available: Math.min(inv.outstanding, inv.available + own.get(inv.id)!.amount) } : inv);
      setOpenInvoices(rows);
    } catch (e) { fail(e, 'Unable to load supplier invoices'); }
  };
  const startPrepare = (supplierId?: number) => {
    setTab('vouchers'); setFormOpen(true); setEditingId(null); setNotice(''); setError('');
    const sid = supplierId ? String(supplierId) : '';
    setHeader({ supplierId: sid, voucherDate: today(), notes: '' }); setPayment(blankPayment);
    void loadOpenInvoices(sid);
  };
  const startEdit = (v: VoucherDetail) => {
    setFormOpen(true); setEditingId(v.id); setNotice('');
    setHeader({ supplierId: String(v.supplierId), voucherDate: v.voucherDate, notes: v.notes || '' });
    setPayment({ paymentMethod: v.paymentMethod, chequeNumber: v.chequeNumber || '', chequeDate: v.chequeDate || '', bankName: v.bankName || '', bankReference: v.bankReference || '', payeeName: v.payeeName || '', acPayeeOnly: v.acPayeeOnly });
    void loadOpenInvoices(String(v.supplierId), Object.fromEntries(v.lines.map((l) => [l.supplierInvoiceId, String(l.amount)])), v);
  };
  const allocationTotal = useMemo(() => Object.values(allocations).reduce((s, v) => s + Math.round((Number(v) || 0) * 100), 0) / 100, [allocations]);
  const submitVoucher = async (e: FormEvent) => {
    e.preventDefault(); setError(''); setNotice('');
    const lines = Object.entries(allocations).filter(([, v]) => Number(v) > 0).map(([id, v]) => ({ supplierInvoiceId: Number(id), amount: Number(v) }));
    if (!lines.length) { setError('Enter a paying amount for at least one invoice.'); return; }
    const over = lines.find((l) => { const inv = openInvoices.find((i) => i.id === l.supplierInvoiceId); return !inv || l.amount > inv.available; });
    if (over) { setError('A paying amount exceeds the invoice\'s available balance.'); return; }
    setBusy(true);
    try {
      const input = { supplierId: Number(header.supplierId), voucherDate: header.voucherDate, notes: header.notes.trim() || null, ...paymentPayload(payment), lines };
      const saved = editingId ? await supplierPaymentsApi.update(editingId, input) : await supplierPaymentsApi.create(input);
      setFormOpen(false); setEditingId(null); setNotice(`Voucher ${saved.voucherNumber} ${editingId ? 'updated' : 'prepared'} and sent for approval.`);
      await loadVouchers(); setSelected(saved);
    } catch (err) { fail(err, 'Unable to save voucher'); } finally { setBusy(false); }
  };

  const act = async (fn: () => Promise<VoucherDetail>, message: string) => {
    setBusy(true); setError(''); setNotice('');
    try { const v = await fn(); setNotice(message.replace('{n}', v.voucherNumber)); await refreshCurrent(v.id); } catch (e) { fail(e, 'Action failed'); } finally { setBusy(false); }
  };
  const isPreparer = !!selected && selected.preparedByUserId === user?.id;

  const voucherTable = (rows: Voucher[], empty: string) => listLoading ? <p className="spay-muted">Loading vouchers…</p> : rows.length === 0 ? <p className="spay-muted">{empty}</p> : <div className="spay-scroll"><table><thead><tr><th>Voucher</th><th>Date</th><th>Supplier</th><th>Method</th><th className="spay-num">Amount</th><th>Status</th><th>Prepared by</th><th /></tr></thead>
    <tbody>{rows.map((v) => <tr key={v.id} className={selected?.id === v.id ? 'spay-row--active' : ''}><td>{v.voucherNumber}</td><td>{v.voucherDate}</td><td>{v.supplierName}</td><td>{methodLabel[v.paymentMethod]}{v.chequeNumber ? ` #${v.chequeNumber}` : ''}</td><td className="spay-num">{money.format(v.totalAmount)}</td><td><Badge tone={statusTone[v.status]}>{v.status}</Badge></td><td>{v.preparedByName || '—'}</td><td><Button size="sm" variant="ghost" onClick={() => void openVoucher(v.id)}>View</Button></td></tr>)}</tbody></table></div>;

  const detail = selected && <section className="spay-card spay-detail" aria-label="Voucher detail">
    <div className="spay-detail__head"><div><h2>{selected.voucherNumber}</h2><p>{selected.supplierName} · {selected.voucherDate} · {methodLabel[selected.paymentMethod]}{selected.chequeNumber ? ` #${selected.chequeNumber} (${selected.chequeDate})` : ''}{selected.bankName ? ` · ${selected.bankName}` : ''}</p></div><Badge tone={statusTone[selected.status]}>{selected.status}</Badge></div>
    <div className="spay-scroll"><table><thead><tr><th>Invoice</th><th>Date</th><th className="spay-num">Invoice</th><th className="spay-num">Paid to date</th><th className="spay-num">Paying</th></tr></thead>
      <tbody>{selected.lines.map((l) => <tr key={l.id}><td>{l.invoiceNumber}{l.orderNumber ? <small className="spay-muted"> · {l.orderNumber}</small> : null}</td><td>{l.invoiceDate}</td><td className="spay-num">{money.format(l.invoiceAmount)}</td><td className="spay-num">{money.format(l.paidAmount)}</td><td className="spay-num">{money.format(l.amount)}</td></tr>)}</tbody>
      <tfoot><tr><td colSpan={4}>Total</td><td className="spay-num">{money.format(selected.totalAmount)}</td></tr></tfoot></table></div>
    {selected.notes && <p>{selected.notes}</p>}
    <ol className="spay-trail">
      <li>Prepared by <strong>{selected.preparedByName || '—'}</strong> · {new Date(selected.preparedAt).toLocaleString('en-IN')}</li>
      {selected.approvedAt && <li>Approved by <strong>{selected.approvedByName}</strong> · {new Date(selected.approvedAt).toLocaleString('en-IN')}{selected.approvalComments ? ` — ${selected.approvalComments}` : ''}</li>}
      {selected.settledAt && <li>Settled by <strong>{selected.settledByName}</strong> · paid on {selected.paidOn}{selected.settlementComments ? ` — ${selected.settlementComments}` : ''}</li>}
      {selected.rejectedAt && <li>Rejected by <strong>{selected.rejectedByName}</strong> · {new Date(selected.rejectedAt).toLocaleString('en-IN')} — {selected.rejectionReason}</li>}
      {selected.cancelledAt && <li>Cancelled by <strong>{selected.cancelledByName}</strong> · {new Date(selected.cancelledAt).toLocaleString('en-IN')} — {selected.cancellationReason}</li>}
    </ol>
    <div className="spay-actions">
      <Button size="sm" variant="secondary" onClick={() => print('voucher')}>Print voucher</Button>
      {selected.paymentMethod === 'cheque' && selected.chequeNumber && (selected.status === 'approved' || selected.status === 'settled') && <Button size="sm" variant="secondary" onClick={() => print('cheque')}>Print cheque</Button>}
      {selected.status === 'draft' && canPrepare && <Button size="sm" variant="ghost" onClick={() => startEdit(selected)}>Edit draft</Button>}
      {(selected.status === 'draft' || selected.status === 'approved') && (canPrepare || canApprove) && <Button size="sm" variant="danger" disabled={busy} onClick={() => setReasonDialog({ kind: 'cancel', reason: '' })}>Cancel voucher</Button>}
    </div>
    {selected.status === 'settled' && <p className="spay-muted">Settled vouchers cannot be cancelled: the supplier invoice payments are already recorded. Raise a separate adjustment if money must be recovered.</p>}
    {selected.status === 'draft' && canApprove && <div className="spay-workflow"><h3>Approval</h3>{isPreparer ? <Alert tone="warning">You prepared this voucher. Another user must approve it.</Alert> : <>
      <label>Approval comments<textarea maxLength={500} value={approveComments} onChange={(e) => setApproveComments(e.target.value)} /></label>
      <div className="spay-actions"><Button disabled={busy} onClick={() => void act(() => supplierPaymentsApi.approve(selected.id, approveComments.trim() || null), 'Voucher {n} approved.')}>Approve payment</Button><Button variant="danger" disabled={busy} onClick={() => setReasonDialog({ kind: 'reject', reason: '' })}>Reject</Button></div></>}</div>}
    {selected.status === 'approved' && canSettle && <div className="spay-workflow"><h3>Settle payment</h3>{isPreparer ? <Alert tone="warning">You prepared this voucher. Another user must settle it.</Alert> : <form className="spay-form" onSubmit={(e) => { e.preventDefault(); setConfirmSettle(true); }}>
      <label>Paid on<input type="date" required min={selected.voucherDate} value={settle.paidOn} onChange={(e) => setSettle({ ...settle, paidOn: e.target.value })} /></label>
      <PaymentFields value={settlePayment} onChange={setSettlePayment} />
      <label className="spay-wide">Settling comments<textarea maxLength={500} value={settle.comments} onChange={(e) => setSettle({ ...settle, comments: e.target.value })} /></label>
      <div className="spay-wide"><Button type="submit" disabled={busy}>Settle {money.format(selected.totalAmount)}</Button></div></form>}</div>}
    {selected.status === 'approved' && canApprove && !isPreparer && !canSettle && <div className="spay-actions"><Button size="sm" variant="danger" disabled={busy} onClick={() => setReasonDialog({ kind: 'reject', reason: '' })}>Reject approved voucher</Button></div>}
    <VoucherSheet voucher={selected} active={printTarget === 'voucher'} />
    {selected.paymentMethod === 'cheque' && <ChequeSheet voucher={selected} active={printTarget === 'cheque'} />}
  </section>;

  const duesRows = dues?.suppliers ?? [];
  const duesInvoices = (dues?.invoices ?? []).filter((i) => duesSupplier == null || i.supplierId === duesSupplier);

  return <div className="spay">
    <PageHeader title="Supplier payments" subtitle="Dealer dues, payment vouchers, approval and settlement." actions={canPrepare ? <Button onClick={() => startPrepare()}>Prepare voucher</Button> : undefined} />
    {error && <Alert tone="error">{error}</Alert>}{notice && <Alert tone="success">{notice}</Alert>}
    <div className="spay-tabs" role="tablist">{([['dues', 'Dues & aging'], ['vouchers', 'Vouchers'], ['approvals', 'Approvals'], ['settled', 'Settlement'], ['reports', 'Reports']] as Array<[Tab, string]>).map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? 'is-active' : ''} onClick={() => setTab(key)}>{label}</button>)}</div>

    {tab === 'dues' && <section className={`spay-card spay-printable${printTarget === 'dues' ? ' spay-printable--on' : ''}`}>
      <form className="spay-filters" onSubmit={(e) => { e.preventDefault(); setDuesSupplier(null); void loadDues(); }}>
        <label>Supplier<select value={duesFilter.supplierId} onChange={(e) => setDuesFilter({ ...duesFilter, supplierId: e.target.value })}><option value="">All suppliers</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label>As of<input type="date" value={duesFilter.asOf} onChange={(e) => setDuesFilter({ ...duesFilter, asOf: e.target.value })} /></label>
        <Button type="submit" size="sm">Refresh</Button><Button type="button" size="sm" variant="secondary" onClick={() => print('dues')}>Print</Button>
      </form>
      <h2>Supplier dues by age <small>as of {dues?.asOf ?? duesFilter.asOf}</small></h2>
      {duesLoading ? <p className="spay-muted">Loading dues…</p> : duesRows.length === 0 ? <p className="spay-muted">No outstanding supplier invoices.</p> : <div className="spay-scroll"><table><thead><tr><th>Supplier</th><th className="spay-num">Invoices</th><th className="spay-num">0–30</th><th className="spay-num">31–60</th><th className="spay-num">61–90</th><th className="spay-num">90+</th><th className="spay-num">Outstanding</th><th className="spay-num">In vouchers</th><th /></tr></thead>
        <tbody>{duesRows.map((s) => <tr key={s.supplierId} className={duesSupplier === s.supplierId ? 'spay-row--active' : ''}><td>{s.supplierName}</td><td className="spay-num">{s.invoiceCount}</td><td className="spay-num">{money.format(s.d0_30)}</td><td className="spay-num">{money.format(s.d31_60)}</td><td className="spay-num">{money.format(s.d61_90)}</td><td className="spay-num">{money.format(s.d90_plus)}</td><td className="spay-num"><strong>{money.format(s.outstanding)}</strong></td><td className="spay-num">{money.format(s.reserved)}</td>
          <td className="spay-noprint"><Button size="sm" variant="ghost" onClick={() => setDuesSupplier(duesSupplier === s.supplierId ? null : s.supplierId)}>Invoices</Button>{canPrepare && <Button size="sm" variant="ghost" onClick={() => startPrepare(s.supplierId)}>Pay</Button>}</td></tr>)}</tbody>
        {dues && <tfoot><tr><td>Total</td><td /><td className="spay-num">{money.format(dues.totals.d0_30)}</td><td className="spay-num">{money.format(dues.totals.d31_60)}</td><td className="spay-num">{money.format(dues.totals.d61_90)}</td><td className="spay-num">{money.format(dues.totals.d90_plus)}</td><td className="spay-num">{money.format(dues.totals.outstanding)}</td><td /><td /></tr></tfoot>}</table></div>}
      {duesSupplier != null && <><h3>Open invoices</h3><div className="spay-scroll"><table><thead><tr><th>Invoice</th><th>Date</th><th>Due</th><th className="spay-num">Age (days)</th><th className="spay-num">Amount</th><th className="spay-num">Paid</th><th className="spay-num">Outstanding</th><th className="spay-num">Available</th></tr></thead>
        <tbody>{duesInvoices.map((i) => <tr key={i.id}><td>{i.invoiceNumber}</td><td>{i.invoiceDate}</td><td>{i.dueDate || '—'}{i.overdueDays != null && i.overdueDays > 0 ? <Badge tone="danger">{i.overdueDays}d overdue</Badge> : null}</td><td className="spay-num">{i.ageDays}</td><td className="spay-num">{money.format(i.amount)}</td><td className="spay-num">{money.format(i.paid)}</td><td className="spay-num">{money.format(i.outstanding)}</td><td className="spay-num">{money.format(i.available)}</td></tr>)}</tbody></table></div></>}
    </section>}

    {tab === 'vouchers' && <>
      {formOpen && canPrepare && <section className="spay-card"><h2>{editingId ? 'Edit draft voucher' : 'Prepare supplier payment'}</h2>
        <form className="spay-form" onSubmit={(e) => void submitVoucher(e)}>
          <label>Supplier<select required disabled={!!editingId} value={header.supplierId} onChange={(e) => { setHeader({ ...header, supplierId: e.target.value }); void loadOpenInvoices(e.target.value); }}><option value="">Select supplier</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}{s.isActive ? '' : ' (inactive)'}</option>)}</select></label>
          <label>Voucher date<input type="date" required value={header.voucherDate} onChange={(e) => setHeader({ ...header, voucherDate: e.target.value })} /></label>
          <PaymentFields value={payment} onChange={setPayment} />
          <label className="spay-wide">Narration / generation comments<textarea maxLength={500} value={header.notes} onChange={(e) => setHeader({ ...header, notes: e.target.value })} /></label>
          <div className="spay-wide">{!header.supplierId ? <p className="spay-muted">Select a supplier to list its open invoices.</p> : openInvoices.length === 0 ? <p className="spay-muted">This supplier has no outstanding invoices.</p> : <div className="spay-scroll"><table><thead><tr><th>Invoice</th><th>Date</th><th className="spay-num">Amount</th><th className="spay-num">Paid</th><th className="spay-num">In other vouchers</th><th className="spay-num">Available</th><th className="spay-num">Paying</th></tr></thead>
            <tbody>{openInvoices.map((i) => <tr key={i.id}><td>{i.invoiceNumber}</td><td>{i.invoiceDate}</td><td className="spay-num">{money.format(i.amount)}</td><td className="spay-num">{money.format(i.paid)}</td><td className="spay-num">{money.format(i.reserved)}</td><td className="spay-num">{money.format(i.available)}</td>
              <td className="spay-num"><input className="spay-amount" type="number" min="0" step="0.01" max={i.available} disabled={i.available <= 0} aria-label={`Paying amount for ${i.invoiceNumber}`} value={allocations[i.id] ?? ''} onChange={(e) => setAllocations({ ...allocations, [i.id]: e.target.value })} />{i.available > 0 && <button type="button" className="spay-link" onClick={() => setAllocations({ ...allocations, [i.id]: String(i.available) })}>Full</button>}</td></tr>)}</tbody>
            <tfoot><tr><td colSpan={6}>Voucher total</td><td className="spay-num"><strong>{money.format(allocationTotal)}</strong></td></tr></tfoot></table></div>}</div>
          <div className="spay-wide spay-actions"><Button type="submit" disabled={busy || allocationTotal <= 0}>{busy ? 'Saving…' : editingId ? 'Save draft' : 'Generate voucher'}</Button><Button type="button" variant="ghost" onClick={() => { setFormOpen(false); setEditingId(null); }}>Close</Button></div>
        </form></section>}
      <section className="spay-card"><form className="spay-filters" onSubmit={(e) => { e.preventDefault(); void loadVouchers(); }}>
        <label>Search<input placeholder="Voucher, supplier or cheque no." value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} /></label>
        <label>Status<select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value as '' | VoucherStatus })}><option value="">All</option>{(['draft', 'approved', 'settled', 'rejected', 'cancelled'] as VoucherStatus[]).map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
        <label>Supplier<select value={filters.supplierId} onChange={(e) => setFilters({ ...filters, supplierId: e.target.value })}><option value="">All</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label>From<input type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} /></label>
        <label>To<input type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} /></label>
        <Button type="submit" size="sm">Search</Button></form>
        {voucherTable(vouchers, 'No vouchers match these filters.')}</section>
      {detail}
    </>}

    {tab === 'approvals' && <><section className="spay-card"><h2>Vouchers awaiting approval</h2>{!canApprove && <p className="spay-muted">You can view pending vouchers; approval needs the supplier payment approval permission.</p>}{voucherTable(vouchers, 'No vouchers are waiting for approval.')}</section>{detail}</>}

    {tab === 'settled' && <><section className="spay-card"><h2>Approved — ready to settle</h2>{voucherTable(vouchers, 'No approved vouchers are waiting for settlement.')}</section>
      <section className="spay-card"><h2>Settled vouchers</h2>{settledList.length === 0 ? <p className="spay-muted">No settled vouchers yet.</p> : <div className="spay-scroll"><table><thead><tr><th>Voucher</th><th>Paid on</th><th>Supplier</th><th>Method</th><th className="spay-num">Amount</th><th>Settled by</th><th /></tr></thead>
        <tbody>{settledList.map((v) => <tr key={v.id}><td>{v.voucherNumber}</td><td>{v.paidOn}</td><td>{v.supplierName}</td><td>{methodLabel[v.paymentMethod]}{v.chequeNumber ? ` #${v.chequeNumber}` : ''}</td><td className="spay-num">{money.format(v.totalAmount)}</td><td>{v.settledByName}</td><td><Button size="sm" variant="ghost" onClick={() => void openVoucher(v.id)}>View</Button></td></tr>)}</tbody></table></div>}</section>
      {detail}</>}

    {tab === 'reports' && <>
      <section className="spay-card"><form className="spay-filters" onSubmit={(e) => { e.preventDefault(); void loadReports(); }}>
        <label>From<input type="date" required value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></label>
        <label>To<input type="date" required min={range.from} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></label>
        <label>Supplier (payments)<select value={range.supplierId} onChange={(e) => setRange({ ...range, supplierId: e.target.value })}><option value="">All</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <Button type="submit" size="sm">Run</Button></form>
        <h2>Vouchers by status <small>voucher date in range</small></h2>
        {reportLoading ? <p className="spay-muted">Loading…</p> : !summary ? null : <div className="spay-stats">{summary.map((s) => <span key={s.status}><Badge tone={statusTone[s.status]}>{s.status}</Badge><strong>{s.count}</strong>{money.format(s.total)}</span>)}</div>}</section>
      <section className={`spay-card spay-printable${printTarget === 'payments' ? ' spay-printable--on' : ''}`}><div className="spay-detail__head"><h2>Payments done <small>{range.from} to {range.to}</small></h2><Button size="sm" variant="secondary" onClick={() => print('payments')}>Print</Button></div>
        {reportLoading ? <p className="spay-muted">Loading…</p> : !paymentsReport || paymentsReport.payments.length === 0 ? <p className="spay-muted">No supplier payments in this period.</p> : <>
          <div className="spay-stats">{Object.entries(paymentsReport.byMethod).map(([m, v]) => <span key={m}>{methodLabel[m] ?? m}<strong>{money.format(v)}</strong></span>)}<span>Total<strong>{money.format(paymentsReport.total)}</strong></span></div>
          <div className="spay-scroll"><table><thead><tr><th>Paid on</th><th>Supplier</th><th>Invoice</th><th>Voucher</th><th>Method</th><th>Reference</th><th className="spay-num">Amount</th></tr></thead>
            <tbody>{paymentsReport.payments.map((p) => <tr key={p.id}><td>{p.paidOn}</td><td>{p.supplierName}</td><td>{p.invoiceNumber}</td><td>{p.voucherNumber ?? <span className="spay-muted">Direct</span>}</td><td>{methodLabel[p.method] ?? p.method}</td><td>{p.reference || '—'}</td><td className="spay-num">{money.format(p.amount)}</td></tr>)}</tbody></table></div></>}</section>
    </>}

    <ConfirmDialog open={!!reasonDialog} tone="danger" title={reasonDialog?.kind === 'reject' ? 'Reject voucher' : 'Cancel voucher'} confirmLabel={reasonDialog?.kind === 'reject' ? 'Reject voucher' : 'Cancel voucher'} confirming={busy}
      message={<label className="spay-reason">{reasonDialog?.kind === 'reject' ? 'Reason for rejection' : 'Reason for cancellation'} — reserved invoice balances will be released.<textarea autoFocus minLength={3} maxLength={500} value={reasonDialog?.reason ?? ''} onChange={(e) => setReasonDialog(reasonDialog ? { ...reasonDialog, reason: e.target.value } : null)} /></label>}
      onCancel={() => setReasonDialog(null)}
      onConfirm={() => {
        if (!selected || !reasonDialog) return;
        const reason = reasonDialog.reason.trim();
        if (reason.length < 3) { setError('Enter a reason of at least 3 characters.'); return; }
        const kind = reasonDialog.kind; setReasonDialog(null);
        void act(() => kind === 'reject' ? supplierPaymentsApi.reject(selected.id, reason) : supplierPaymentsApi.cancel(selected.id, reason), kind === 'reject' ? 'Voucher {n} rejected.' : 'Voucher {n} cancelled.');
      }} />
    <ConfirmDialog open={confirmSettle && !!selected} title="Settle payment" confirmLabel="Settle and record payment" confirming={busy}
      message={selected ? `Record ${money.format(selected.totalAmount)} paid to ${selected.supplierName} on ${settle.paidOn}? Payments will be posted against ${selected.lines.length} supplier invoice(s) and cannot be cancelled afterwards.` : ''}
      onCancel={() => setConfirmSettle(false)}
      onConfirm={() => { if (!selected) return; setConfirmSettle(false); void act(() => supplierPaymentsApi.settle(selected.id, { paidOn: settle.paidOn, comments: settle.comments.trim() || null, ...paymentPayload(settlePayment) }), 'Voucher {n} settled.'); }} />
  </div>;
}
export default SupplierPaymentsPage;
