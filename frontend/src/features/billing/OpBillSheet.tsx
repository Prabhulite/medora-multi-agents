import { PrintLetterhead, formatPrintDate } from '../../components/print/PrintDocument';
import type { Letterhead } from '../../lib/hospital';
import type { BillingInvoice } from './billing.api';

const inr = (value: number | null | undefined) => new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value ?? 0));

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function below1000(n: number): string {
  const h = Math.floor(n / 100); const r = n % 100;
  const rest = r < 20 ? ONES[r] : `${TENS[Math.floor(r / 10)]}${r % 10 ? ` ${ONES[r % 10]}` : ''}`;
  return [h ? `${ONES[h]} Hundred` : '', rest].filter(Boolean).join(' ');
}
/** Indian numbering (lakh, crore): 1,25,300 -> "One Lakh Twenty Five Thousand Three Hundred". */
export function rupeesInWords(amount: number) {
  let n = Math.floor(Math.abs(amount));
  const paise = Math.round((Math.abs(amount) - n) * 100);
  if (n === 0 && paise === 0) return 'Rupees Zero Only';
  const parts: string[] = [];
  for (const [size, name] of [[10000000, 'Crore'], [100000, 'Lakh'], [1000, 'Thousand']] as const) {
    if (n >= size) { parts.push(`${below1000(Math.floor(n / size))} ${name}`); n %= size; }
  }
  if (n) parts.push(below1000(n));
  return `Rupees ${parts.join(' ') || 'Zero'}${paise ? ` and ${below1000(paise)} Paise` : ''} Only`;
}

const METHOD: Record<string, string> = { cash: 'Cash', card: 'Card', upi: 'UPI', bank_transfer: 'Bank transfer' };

/** Printed OP bill / receipt on the hospital letterhead (logo, name, address, GSTIN). */
export function OpBillSheet({ invoice, letterhead }: { invoice: BillingInvoice; letterhead: Letterhead | null }) {
  const items = invoice.items ?? [];
  const total = Number(invoice.totalAmount ?? items.reduce((sum, item) => sum + Number(item.total ?? item.quantity * item.unitPrice), 0));
  const paid = Number(invoice.paidAmount ?? 0);
  const balance = Number(invoice.balanceAmount ?? Math.max(0, total - paid));
  const discount = Number(invoice.discountAmount ?? 0);
  const tax = Number(invoice.taxAmount ?? 0);
  const notes = (invoice.notes || '').split(' | ').filter((part) => !part.startsWith('Quick OP bill'));
  return <article className="print-sheet op-bill-print">
    <PrintLetterhead letterhead={letterhead} title={balance > 0 ? 'OP Bill' : 'OP Bill / Receipt'} />
    <section className="print-info">
      <div><span>Bill No: </span><strong>{invoice.invoiceNumber}</strong></div>
      <div><span>Date: </span><strong>{formatPrintDate(invoice.invoiceDate || new Date(), true)}</strong></div>
      <div><span>UHID: </span><strong>{invoice.patientMrdNumber || '—'}</strong></div>
      <div><span>Patient: </span><strong>{invoice.patientName || '—'}</strong></div>
      {notes.map((note) => { const [k, ...v] = note.split(': '); return v.length ? <div key={note}><span>{k}: </span><strong>{v.join(': ')}</strong></div> : <div key={note}><strong>{note}</strong></div>; })}
    </section>
    <table style={{ marginTop: 8 }}>
      <thead><tr><th style={{ width: 28 }}>#</th><th>Particulars</th><th className="num">Qty</th><th className="num">Rate (₹)</th><th className="num">Amount (₹)</th></tr></thead>
      <tbody>{items.map((item, index) => <tr key={item.id ?? index}><td>{index + 1}</td><td>{item.description}</td><td className="num">{item.quantity}</td><td className="num">{inr(item.unitPrice)}</td><td className="num">{inr(item.total ?? item.quantity * item.unitPrice)}</td></tr>)}</tbody>
    </table>
    <table className="op-bill-print__totals">
      <tbody>
        {discount > 0 ? <tr><td>Discount</td><td className="num">− {inr(discount)}</td></tr> : null}
        {tax > 0 ? <tr><td>GST</td><td className="num">{inr(tax)}</td></tr> : null}
        <tr className="op-bill-print__grand"><td><strong>Total</strong></td><td className="num"><strong>₹ {inr(total)}</strong></td></tr>
        <tr><td>Received</td><td className="num">₹ {inr(paid)}</td></tr>
        <tr><td><strong>Balance</strong></td><td className="num"><strong>₹ {inr(balance)}</strong></td></tr>
      </tbody>
    </table>
    <p className="op-bill-print__words"><strong>Amount in words:</strong> {rupeesInWords(total)}</p>
    {invoice.payments?.length ? <p><strong>Paid by:</strong> {invoice.payments.map((p) => `${METHOD[p.method] ?? p.method} ₹${inr(p.amount)}${p.referenceNumber && !p.referenceNumber.startsWith('Quick bill') ? ` (Ref ${p.referenceNumber})` : ''}`).join(', ')}</p> : null}
    <div className="print-signature">
      <div><small>This is a computer generated bill.{letterhead?.gstNumber ? ` GSTIN ${letterhead.gstNumber}.` : ''} Healthcare services are exempt from GST.</small></div>
      <div><strong>Authorised signatory</strong><br />{letterhead?.hospitalName}</div>
    </div>
    <footer className="print-footer"><span>{letterhead?.hospitalName} · {invoice.invoiceNumber}</span><span>Printed {formatPrintDate(new Date(), true)}</span></footer>
  </article>;
}
