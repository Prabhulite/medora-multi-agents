import type { ReactNode } from 'react';
import type { BillDetail, PartnerType, Receipt, Statement } from './referral-partners.api';

export const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
export const fmt = (value: number) => inr.format(value);
export const TYPE_LABELS: Record<PartnerType, string> = { collecting_centre: 'Collecting centre', agency: 'Agency', online_agent: 'Online booking agent' };
export const KIND_LABELS: Record<string, string> = { deposit: 'Deposit receipt', credit_note: 'Credit note', debit_note: 'Debit note', payment_to_partner: 'Payment to partner' };
export const ENTRY_LABELS: Record<string, string> = { bill: 'Bill', deposit: 'Deposit', credit_note: 'Credit note', debit_note: 'Debit note', refund: 'Refund', payment_to_partner: 'Payment to partner', cancellation: 'Cancellation', commission: 'Commission' };
export const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const monthStart = () => `${today().slice(0, 8)}01`;

export type RequestPrint = (node: ReactNode) => void;

export function StatusPill({ status }: { status: string }) {
  return <span className={`rp-pill rp-pill--${status}`}>{status.replace(/_/g, ' ')}</span>;
}

export function Empty({ loading, error, empty, children }: { loading: boolean; error?: string; empty: boolean; children: ReactNode }) {
  if (loading) return <p className="rp-muted" role="status">Loading…</p>;
  if (error) return <p className="rp-error" role="alert">{error}</p>;
  if (empty) return <p className="rp-muted">Nothing to show yet.</p>;
  return <>{children}</>;
}

function PrintHeader({ title, number }: { title: string; number: string }) {
  return <header className="rp-print__head"><div><strong>Medora Hospital</strong><span>Referral partner services</span></div><div><h1>{title}</h1><span>{number}</span></div></header>;
}

export function BillPrint({ bill }: { bill: BillDetail }) {
  return <article className="rp-print__doc">
    <PrintHeader title={bill.status === 'cancelled' ? 'Partner bill (CANCELLED)' : 'Partner bill'} number={bill.billNumber} />
    <dl className="rp-print__meta">
      <div><dt>Partner</dt><dd>{bill.partner ? `${bill.partner.name} (${bill.partner.code})` : '—'}</dd></div>
      <div><dt>Date</dt><dd>{bill.billDate}</dd></div>
      <div><dt>Patient</dt><dd>{bill.patientName}{bill.patientPhone ? ` · ${bill.patientPhone}` : ''}</dd></div>
      <div><dt>Reference</dt><dd>{bill.referenceBookNumber ? `Book ${bill.referenceBookNumber} / ${bill.referenceNumber}` : '—'}</dd></div>
      {bill.referringDoctor && <div><dt>Referring doctor</dt><dd>{bill.referringDoctor}</dd></div>}
    </dl>
    <table><thead><tr><th>#</th><th>Item</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead><tbody>
      {bill.lines.map((l, i) => <tr key={l.id}><td>{i + 1}</td><td>{l.description}{l.refunded ? ' (refunded)' : ''}</td><td>{l.quantity}</td><td>{fmt(l.unitPrice)}</td><td>{fmt(l.lineTotal)}</td></tr>)}
    </tbody><tfoot>
      <tr><td colSpan={4}>Gross total</td><td>{fmt(bill.grossTotal)}</td></tr>
      {bill.refundedAmount > 0 && <tr><td colSpan={4}>Refunded</td><td>-{fmt(bill.refundedAmount)}</td></tr>}
      <tr><td colSpan={4}>Net total</td><td>{fmt(bill.netTotal)}</td></tr>
    </tfoot></table>
    {bill.cancelReason && <p>Cancelled: {bill.cancelReason}</p>}
    <footer className="rp-print__sign"><span>Prepared by</span><span>Partner signature</span></footer>
  </article>;
}

export function ReceiptPrint({ receipt }: { receipt: Receipt }) {
  return <article className="rp-print__doc">
    <PrintHeader title={`${KIND_LABELS[receipt.kind]}${receipt.status === 'cancelled' ? ' (CANCELLED)' : ''}`} number={receipt.receiptNumber} />
    <dl className="rp-print__meta">
      <div><dt>Partner</dt><dd>{receipt.partner ? `${receipt.partner.name} (${receipt.partner.code})` : '—'}</dd></div>
      <div><dt>Date</dt><dd>{receipt.receiptDate}</dd></div>
      <div><dt>Amount</dt><dd><strong>{fmt(receipt.amount)}</strong></dd></div>
      {receipt.paymentMethod && <div><dt>Method</dt><dd>{receipt.paymentMethod.replace(/_/g, ' ')}</dd></div>}
      {receipt.reference && <div><dt>Reference</dt><dd>{receipt.reference}</dd></div>}
      {receipt.reason && <div><dt>Reason</dt><dd>{receipt.reason}</dd></div>}
    </dl>
    <footer className="rp-print__sign"><span>Authorised signature</span><span>Received by</span></footer>
  </article>;
}

export function StatementPrint({ statement }: { statement: Statement }) {
  return <article className="rp-print__doc">
    <PrintHeader title="Partner account statement" number={`${statement.from ?? 'Beginning'} to ${statement.to ?? today()}`} />
    <dl className="rp-print__meta">
      <div><dt>Partner</dt><dd>{statement.partner.name} ({statement.partner.code}) · {TYPE_LABELS[statement.partner.partnerType]}</dd></div>
      <div><dt>Credit limit</dt><dd>{fmt(statement.partner.creditLimit)}</dd></div>
    </dl>
    <StatementTable statement={statement} />
  </article>;
}

export function StatementTable({ statement }: { statement: Statement }) {
  return <table className="rp-table"><thead><tr><th>Date</th><th>Type</th><th>Document</th><th>Description</th><th className="rp-num">Debit</th><th className="rp-num">Credit</th><th className="rp-num">Balance</th></tr></thead><tbody>
    <tr className="rp-row-strong"><td colSpan={6}>Opening balance</td><td className="rp-num">{fmt(statement.openingBalance)}</td></tr>
    {statement.entries.map((e) => <tr key={e.id}><td>{e.entryDate}</td><td>{ENTRY_LABELS[e.entryType] ?? e.entryType}</td><td>{e.documentNumber}</td><td>{e.description}</td><td className="rp-num">{e.debit ? fmt(e.debit) : ''}</td><td className="rp-num">{e.credit ? fmt(e.credit) : ''}</td><td className="rp-num">{fmt(e.balance)}</td></tr>)}
    <tr className="rp-row-strong"><td colSpan={4}>Totals / closing balance</td><td className="rp-num">{fmt(statement.totalDebit)}</td><td className="rp-num">{fmt(statement.totalCredit)}</td><td className="rp-num">{fmt(statement.closingBalance)}</td></tr>
  </tbody></table>;
}
