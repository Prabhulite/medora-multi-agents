import { PrintLetterhead, formatPrintDate } from '../../components/print/PrintDocument';
import type { Letterhead } from '../../lib/hospital';
import type { BillingInvoice } from './billing.api';
import { gstSummary, splitGst } from '../../lib/gst';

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

/** Line as printed: "Lab:"/"Scan:" prefix and order number dropped, doctor added ("CBC | Dr. Prabhu"). */
function printName(item: { description: string; doctorName?: string | null }) {
  const name = item.description.replace(/^(Lab|Scan|Imaging):\s*/i, '').replace(/\s*\((?:LAB|RAD|SURG|ER)\/[^)]*\)\s*$/i, '').trim();
  return item.doctorName && !name.toLowerCase().includes(item.doctorName.toLowerCase()) ? `${name} | ${item.doctorName}` : name;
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
  // GST columns only when the bill has taxable lines (prices include GST).
  const gst = gstSummary(items.map((item) => ({ amount: Number(item.total ?? item.quantity * item.unitPrice), gstRate: item.gstRate })));
  const taxable = gst.length > 0;
  // Lines that name a section print under headings with "Item | Doctor" and a total per heading (hospital style).
  const grouped = items.some((item) => item.section);
  const sections = [...new Set(items.map((item) => item.section || 'Other services'))].map((name) => {
    const rows = items.filter((item) => (item.section || 'Other services') === name);
    return { name, items: rows, total: rows.reduce((sum, item) => sum + Number(item.total ?? item.quantity * item.unitPrice), 0) };
  });
  const parts = (invoice.notes || '').split(' | ');
  // A day-care surgery bill that used an advance receipt shows it as "Less advance paid (INV/…)" instead of a discount.
  const advanceNote = parts.find((p) => p.startsWith('Advance adjusted'))?.replace(/^Advance adjusted: ₹[\d.]+\s*/, '') ?? '';
  // Bills made from the Laboratory / Radiology screens say so in the title instead of a note line.
  const kind = parts.includes('Laboratory bill') ? 'Lab' : parts.includes('Radiology bill') ? 'Imaging' : parts.includes('Surgery bill') ? 'Surgery' : parts.includes('Emergency bill') ? 'Emergency' : parts.includes('Surgery advance') ? 'Advance' : 'OP';
  const notes = parts.filter((part) => part && !part.startsWith('Quick OP bill') && part !== 'Laboratory bill' && part !== 'Radiology bill' && part !== 'Surgery bill' && part !== 'Emergency bill' && part !== 'Surgery advance' && !part.startsWith('Advance adjusted'));
  return <article className="print-sheet op-bill-print">
    <PrintLetterhead letterhead={letterhead} title={balance > 0 ? `${kind} Bill` : `${kind} Bill / Receipt`} />
    <section className="print-info">
      <div><span>Bill No: </span><strong>{invoice.invoiceNumber}</strong></div>
      <div><span>Date: </span><strong>{formatPrintDate(invoice.invoiceDate || new Date(), true)}</strong></div>
      <div><span>UHID: </span><strong>{invoice.patientMrdNumber || '—'}</strong></div>
      <div><span>Patient: </span><strong>{invoice.patientName || '—'}</strong></div>
      {invoice.patient?.gender || invoice.patient?.ageYears != null ? <div><span>Gender | Age: </span><strong>{[invoice.patient?.gender ? invoice.patient.gender[0].toUpperCase() + invoice.patient.gender.slice(1) : null, invoice.patient?.ageYears != null ? `${invoice.patient.ageYears} y` : null].filter(Boolean).join(' | ')}</strong></div> : null}
      {notes.map((note) => { const [k, ...v] = note.split(': '); return v.length ? <div key={note}><span>{k}: </span><strong>{v.join(': ')}</strong></div> : <div key={note}><strong>{note}</strong></div>; })}
    </section>
    {grouped ? <table className="op-bill-print__detail" style={{ marginTop: 8 }}>
      <thead><tr><th style={{ width: 28 }}>#</th><th>Particulars</th><th style={{ width: 86 }}>Date</th><th className="num" style={{ width: 40 }}>Qty</th><th className="num">{taxable ? 'Rate excl. GST' : 'Unit rate'}</th>{taxable ? <><th className="num">GST %</th><th className="num">GST</th></> : null}<th className="num">Amount (₹)</th></tr></thead>
      <tbody>{sections.map((section, si) => {
        const before = sections.slice(0, si).reduce((n, x) => n + x.items.length, 0);
        return [
          <tr key={`h-${section.name}`} className="ip-bill__group"><td colSpan={taxable ? 8 : 6}><span className="ip-bill__section">{section.name}</span></td></tr>,
          ...section.items.map((item, i) => { const amount = Number(item.total ?? item.quantity * item.unitPrice); const g = splitGst(amount, item.gstRate); return <tr key={item.id ?? `${si}-${i}`}>
            <td>{before + i + 1}.</td>
            <td>{printName(item)}</td>
            <td className="ip-bill__date">{formatPrintDate(invoice.invoiceDate || new Date())}</td>
            <td className="num">{item.quantity}</td>
            <td className="num">{inr(taxable ? g.taxable / (Number(item.quantity) || 1) : item.unitPrice)}</td>
            {taxable ? <><td className="num">{item.gstRate ? `${item.gstRate}%` : 'Exempt'}</td><td className="num">{inr(g.gst)}</td></> : null}
            <td className="num">{inr(amount)}</td>
          </tr>; }),
          <tr key={`s-${section.name}`} className="ip-bill__subtotal"><td colSpan={taxable ? 7 : 5} className="num"><strong>Total</strong></td><td className="num"><span className="ip-bill__section-total">{inr(section.total)}</span></td></tr>,
        ];
      })}</tbody>
    </table> : null}
    {!grouped ? <>    {taxable ? <table style={{ marginTop: 8 }}>
      <thead><tr><th style={{ width: 28 }}>#</th><th>Particulars</th><th className="num">Qty</th><th className="num">Rate excl. GST (₹)</th><th className="num">GST %</th><th className="num">GST (₹)</th><th className="num">Amount (₹)</th></tr></thead>
      <tbody>{items.map((item, index) => { const amount = Number(item.total ?? item.quantity * item.unitPrice); const g = splitGst(amount, item.gstRate); return <tr key={item.id ?? index}><td>{index + 1}</td><td>{item.description}</td><td className="num">{item.quantity}</td><td className="num">{inr(g.taxable / (Number(item.quantity) || 1))}</td><td className="num">{item.gstRate ? `${item.gstRate}%` : 'Exempt'}</td><td className="num">{inr(g.gst)}</td><td className="num">{inr(amount)}</td></tr>; })}</tbody>
    </table> : <table style={{ marginTop: 8 }}>
      <thead><tr><th style={{ width: 28 }}>#</th><th>Particulars</th><th className="num">Qty</th><th className="num">Rate (₹)</th><th className="num">Amount (₹)</th></tr></thead>
      <tbody>{items.map((item, index) => <tr key={item.id ?? index}><td>{index + 1}</td><td>{item.description}</td><td className="num">{item.quantity}</td><td className="num">{inr(item.unitPrice)}</td><td className="num">{inr(item.total ?? item.quantity * item.unitPrice)}</td></tr>)}</tbody>
    </table>}</> : null}
    <table className="op-bill-print__totals">
      <tbody>
        {discount > 0 ? <tr><td>{advanceNote ? `Less advance paid ${advanceNote}` : 'Discount'}</td><td className="num">− {inr(discount)}</td></tr> : null}
        {tax > 0 ? <tr><td>GST</td><td className="num">{inr(tax)}</td></tr> : null}
        <tr className="op-bill-print__grand"><td><strong>Total</strong></td><td className="num"><strong>₹ {inr(total)}</strong></td></tr>
        <tr><td>Received</td><td className="num">₹ {inr(paid)}</td></tr>
        <tr><td><strong>Balance</strong></td><td className="num"><strong>₹ {inr(balance)}</strong></td></tr>
      </tbody>
    </table>
    <p className="op-bill-print__words"><strong>Amount in words:</strong> {rupeesInWords(total)}</p>
    {invoice.payments?.length ? <table className="op-bill-print__receipts"><thead><tr><th>Receipt date</th><th>Mode</th><th>Reference</th><th className="num">Amount (₹)</th></tr></thead>
      <tbody>{invoice.payments.map((p) => <tr key={p.id}><td>{formatPrintDate(p.paidAt, true)}</td><td>{METHOD[p.method] ?? p.method}</td><td>{p.referenceNumber && !p.referenceNumber.startsWith('Quick bill') ? p.referenceNumber : '—'}</td><td className="num">{inr(p.amount)}</td></tr>)}</tbody>
    </table> : null}
    <div className="print-signature">
      <div><small>This is a computer generated bill.{letterhead?.gstNumber ? ` GSTIN ${letterhead.gstNumber}.` : ''} {taxable ? ' Prices include GST as shown. Healthcare services on this bill are exempt from GST.' : ' Healthcare services are exempt from GST.'}</small></div>
      <div><strong>Authorised signatory</strong><br />{letterhead?.hospitalName}</div>
    </div>
    <footer className="print-footer"><span>{letterhead?.hospitalName} · {invoice.invoiceNumber}</span><span>Printed {formatPrintDate(new Date(), true)}</span></footer>
  </article>;
}
