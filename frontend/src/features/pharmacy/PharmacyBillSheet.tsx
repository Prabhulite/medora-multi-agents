import { PrintLetterhead, formatPrintDate } from '../../components/print/PrintDocument';
import type { Letterhead } from '../../lib/hospital';
import { rupeesInWords } from '../billing/OpBillSheet';
import type { PharmacyBill } from './pharmacy.api';

const fmt = (n: number) => new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
/** MM/YY; a medicine given from the shelf (not in system stock) has no batch or expiry. */
const expiry = (iso: string | null) => { if (!iso) return '—'; const [y, m] = iso.split('-'); return `${m}/${y.slice(2)}`; };

/** GST inside an MRP-inclusive amount: taxable value = amount / (1 + rate). */
export function splitGst(amount: number, rate: number | null) {
  if (!rate) return { taxable: amount, gst: 0 };
  const taxable = Math.round((amount / (1 + rate / 100)) * 100) / 100;
  return { taxable, gst: Math.round((amount - taxable) * 100) / 100 };
}

/**
 * Pharmacy bill on the hospital letterhead. Prices are MRP (GST included); the GST inside each line is shown
 * as CGST + SGST (half each) with the HSN code, as required on a pharmacy bill.
 */
export function PharmacyBillSheet({ bill, letterhead }: { bill: PharmacyBill; letterhead: Letterhead | null }) {
  const rows = bill.lines.map((line) => ({ ...line, ...splitGst(line.amount, line.gstRate) }));
  const taxable = rows.reduce((t, r) => t + r.taxable, 0);
  const gst = rows.reduce((t, r) => t + r.gst, 0);
  const byRate = [...new Set(rows.map((r) => r.gstRate ?? 0))].sort((a, b) => a - b).map((rate) => {
    const rs = rows.filter((r) => (r.gstRate ?? 0) === rate);
    return { rate, taxable: rs.reduce((t, r) => t + r.taxable, 0), gst: rs.reduce((t, r) => t + r.gst, 0) };
  });
  const paidBy = [...new Set(bill.payments.map((p) => p.method.replace('_', ' ').toUpperCase()))].join(', ');
  return <article className="print-sheet pharmacy-bill">
    <PrintLetterhead letterhead={letterhead} title="Pharmacy bill" />
    <section className="print-info">
      <div><span>Bill No: </span><strong>{bill.invoiceNumber}</strong></div>
      <div><span>Date: </span><strong>{formatPrintDate(bill.billedAt, true)}</strong></div>
      <div><span>UHID: </span><strong>{bill.patientMrdNumber}</strong></div>
      <div><span>Patient: </span><strong>{bill.patientName}</strong></div>
      {bill.doctorName ? <div><span>Prescribed by: </span><strong>{bill.doctorName}</strong></div> : null}
      {bill.rxNumber ? <div><span>Prescription No: </span><strong>{bill.rxNumber}</strong></div> : null}
    </section>
    <table>
      <thead><tr><th style={{ width: 24 }}>#</th><th>Medicine</th><th>HSN</th><th>Batch</th><th>Exp</th><th className="num">Qty</th><th className="num">Rate excl. GST</th><th className="num">GST %</th><th className="num">GST</th><th className="num">Amount</th></tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>
        <td>{i + 1}</td><td><strong>{r.medicineName}</strong>{r.genericName ? <><br /><small>{r.genericName}</small></> : null}</td>
        <td>{r.hsnCode || '—'}</td><td>{r.batchNumber}</td><td>{expiry(r.expiryDate)}</td>
        <td className="num">{r.quantity}</td><td className="num">{fmt(r.taxable / (r.quantity || 1))}</td><td className="num">{r.gstRate === null ? '—' : `${r.gstRate}%`}</td><td className="num">{fmt(r.gst)}</td><td className="num">{fmt(r.amount)}</td>
      </tr>)}</tbody>
    </table>
    <div className="pharmacy-bill__bottom">
      <table className="pharmacy-bill__gst">
        <thead><tr><th>GST %</th><th className="num">Taxable</th><th className="num">CGST</th><th className="num">SGST</th></tr></thead>
        <tbody>{byRate.map((g) => <tr key={g.rate}><td>{g.rate}%</td><td className="num">{fmt(g.taxable)}</td><td className="num">{fmt(g.gst / 2)}</td><td className="num">{fmt(g.gst / 2)}</td></tr>)}</tbody>
      </table>
      <table className="pharmacy-bill__totals">
        <tbody>
          <tr><td>Taxable value</td><td className="num">{fmt(taxable)}</td></tr>
          <tr><td>CGST + SGST (included)</td><td className="num">{fmt(gst)}</td></tr>
          <tr className="pharmacy-bill__net"><td><strong>Bill amount (MRP)</strong></td><td className="num"><strong>₹ {fmt(bill.total)}</strong></td></tr>
          <tr><td>Paid{paidBy ? ` (${paidBy})` : ''}</td><td className="num">{fmt(bill.paidAmount)}</td></tr>
          {bill.balanceAmount > 0 ? <tr><td><strong>Balance due</strong></td><td className="num"><strong>{fmt(bill.balanceAmount)}</strong></td></tr> : null}
        </tbody>
      </table>
    </div>
    <p className="op-bill-print__words"><strong>Amount in words:</strong> {rupeesInWords(bill.total)}</p>
    <p><small>Amount = MRP, which includes GST (e.g. ₹100 at 18% = ₹84.75 + ₹15.25 GST). Medicines once sold are taken back only as per hospital policy, with this bill and in original condition. Check expiry before use.</small></p>
    <div className="print-signature"><div>Patient / attendant signature</div><div>Pharmacist</div></div>
    <footer className="print-footer"><span>{letterhead?.hospitalName || 'Medora'} · {bill.invoiceNumber}</span><span>Printed {formatPrintDate(new Date(), true)}</span></footer>
  </article>;
}
