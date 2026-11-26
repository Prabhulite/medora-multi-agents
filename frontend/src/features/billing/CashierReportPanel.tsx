import { useEffect, useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { getErrorMessage } from '../../lib/api';
import { useLetterhead } from '../../lib/hospital';
import { PrintDocument, PrintLetterhead, formatPrintDate, printThen } from '../../components/print/PrintDocument';
import { useAuth } from '../auth/AuthContext';
import { billingApi, type CashierReport } from './billing.api';

const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const dateInput = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const displayMoney = (value: string) => currency.format(Number(value));

export function CashierReportPanel({ onClose }: { onClose: () => void }) {
  const [from, setFrom] = useState(() => dateInput(new Date()));
  const [to, setTo] = useState(() => dateInput(new Date()));
  const [report, setReport] = useState<CashierReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const letterhead = useLetterhead();
  const { user } = useAuth();
  // Print on the hospital letterhead (wait briefly for the logo; print anyway after 3 s).
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    if (!printing) return;
    const timer = window.setTimeout(() => { printThen(() => setPrinting(false)); }, letterhead ? 150 : 3000);
    return () => window.clearTimeout(timer);
  }, [printing, letterhead]);
  const load = async (start: string, end: string) => {
    setLoading(true); setError('');
    try { setReport(await billingApi.cashierReport(start, end)); }
    catch (err) { setReport(null); setError(getErrorMessage(err, 'Unable to load cashier report')); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(from, to); }, []);
  const download = async () => {
    if (!report) return;
    setExporting(true); setError('');
    try { await billingApi.downloadCashierReport(report.from, report.to); }
    catch (err) { setError(getErrorMessage(err, 'Unable to export cashier report')); }
    finally { setExporting(false); }
  };
  return <div className="billing-modal-backdrop" role="presentation" onClick={onClose}>
    <section className="billing-modal billing-modal--wide" role="dialog" aria-modal="true" aria-labelledby="cashier-report-title" onClick={(event) => event.stopPropagation()}>
      <div className="billing-modal__header"><div><span className="billing-eyebrow">COLLECTIONS</span><h2 id="cashier-report-title">Cashier report</h2></div><button type="button" onClick={onClose} aria-label="Close cashier report">×</button></div>
      <div className="billing-form">
        <form className="billing-filter" onSubmit={(event) => { event.preventDefault(); void load(from, to); }}><Input label="From" type="date" required value={from} onChange={(event) => setFrom(event.target.value)} /><Input label="To" type="date" required value={to} onChange={(event) => setTo(event.target.value)} /><Button type="submit" loading={loading}>Run report</Button></form>
        <small>Dates follow the hospital database session time. Maximum range: 90 days.</small>
        {error && <Alert tone="error">{error}</Alert>}
        {report && <><div className="cashier-report__actions"><Button type="button" onClick={() => setPrinting(true)}>Print report</Button><Button type="button" variant="secondary" loading={exporting} onClick={() => void download()}>Export CSV</Button></div><div className="billing-ledger-summary"><span>Received<strong>{displayMoney(report.totals.received)}</strong></span><span>Refunded<strong>{displayMoney(report.totals.refunded)}</strong></span><span>Net collections<strong>{displayMoney(report.totals.net)}</strong></span></div>
          <h3>By payment method</h3>
          <div className="billing-ledger-scroll"><table className="billing-ledger-table"><thead><tr><th>Method</th><th>Payments</th><th>Received</th><th>Refunds</th><th>Refunded</th><th>Net</th></tr></thead><tbody>{report.rows.map((row) => <tr key={row.method}><td>{row.method.replaceAll('_', ' ')}</td><td>{row.paymentCount}</td><td>{displayMoney(row.received)}</td><td>{row.refundCount}</td><td>{displayMoney(row.refunded)}</td><td><strong>{displayMoney(row.net)}</strong></td></tr>)}{report.rows.length === 0 && <tr><td colSpan={6}>No payments or refunds in this period.</td></tr>}</tbody></table></div>
          <h3>Cash handled by staff</h3>
          <div className="billing-ledger-scroll"><table className="billing-ledger-table"><thead><tr><th>Staff member</th><th>Payments</th><th>Cash received</th><th>Refunds</th><th>Cash refunded</th><th>Net cash</th></tr></thead><tbody>{report.cashiers.map((row) => <tr key={row.cashierId ?? 'unassigned'}><td>{row.cashierName}</td><td>{row.paymentCount}</td><td>{displayMoney(row.received)}</td><td>{row.refundCount}</td><td>{displayMoney(row.refunded)}</td><td><strong>{displayMoney(row.net)}</strong></td></tr>)}{report.cashiers.length === 0 && <tr><td colSpan={6}>No cash transactions in this period.</td></tr>}</tbody></table></div></>}
      </div>
    </section>
    {printing && report ? <PrintDocument><CashierReportSheet report={report} letterhead={letterhead} printedBy={user?.fullName ?? null} /></PrintDocument> : null}
  </div>;
}

const methodName = (m: string) => ({ cash: 'Cash', upi: 'UPI', card: 'Card', bank_transfer: 'Bank transfer', cheque: 'Cheque', credit: 'Credit' } as Record<string, string>)[m] ?? m.replaceAll('_', ' ');

/** Cashier report on the hospital letterhead: totals, by payment method, and cash handled by each staff member. */
function CashierReportSheet({ report, letterhead, printedBy }: { report: CashierReport; letterhead: ReturnType<typeof useLetterhead>; printedBy: string | null }) {
  const period = report.from === report.to ? formatPrintDate(report.from) : `${formatPrintDate(report.from)} to ${formatPrintDate(report.to)}`;
  return <article className="print-sheet cashier-report-print">
    <PrintLetterhead letterhead={letterhead} title="Cashier Report" />
    <section className="print-info">
      <div><span>Period: </span><strong>{period}</strong></div>
      <div><span>Printed by: </span><strong>{printedBy || '—'}</strong></div>
    </section>
    <table style={{ marginTop: 8 }}><tbody><tr><td>Received</td><td className="num">{displayMoney(report.totals.received)}</td><td>Refunded</td><td className="num">{displayMoney(report.totals.refunded)}</td><td><strong>Net collections</strong></td><td className="num"><strong>{displayMoney(report.totals.net)}</strong></td></tr></tbody></table>
    <h2>By payment method</h2>
    <table><thead><tr><th>Method</th><th className="num">Payments</th><th className="num">Received</th><th className="num">Refunds</th><th className="num">Refunded</th><th className="num">Net</th></tr></thead>
      <tbody>{report.rows.map((row) => <tr key={row.method}><td>{methodName(row.method)}</td><td className="num">{row.paymentCount}</td><td className="num">{displayMoney(row.received)}</td><td className="num">{row.refundCount}</td><td className="num">{displayMoney(row.refunded)}</td><td className="num"><strong>{displayMoney(row.net)}</strong></td></tr>)}{report.rows.length === 0 && <tr><td colSpan={6}>No payments or refunds in this period.</td></tr>}</tbody></table>
    <h2>Cash handled by staff</h2>
    <table><thead><tr><th>Staff member</th><th className="num">Payments</th><th className="num">Cash received</th><th className="num">Refunds</th><th className="num">Cash refunded</th><th className="num">Net cash</th></tr></thead>
      <tbody>{report.cashiers.map((row) => <tr key={row.cashierId ?? 'unassigned'}><td>{row.cashierName}</td><td className="num">{row.paymentCount}</td><td className="num">{displayMoney(row.received)}</td><td className="num">{row.refundCount}</td><td className="num">{displayMoney(row.refunded)}</td><td className="num"><strong>{displayMoney(row.net)}</strong></td></tr>)}{report.cashiers.length === 0 && <tr><td colSpan={6}>No cash transactions in this period.</td></tr>}</tbody></table>
    <div className="print-signature"><div><strong>Cashier</strong><br />{printedBy || ''}</div><div><strong>Checked by</strong><br />{letterhead?.hospitalName}</div></div>
    <footer className="print-footer"><span>{letterhead?.hospitalName} · Cashier report · {period}</span><span>Printed {formatPrintDate(new Date(), true)}</span></footer>
  </article>;
}
