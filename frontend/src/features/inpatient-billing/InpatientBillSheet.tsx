import { PrintLetterhead, formatPrintDate } from '../../components/print/PrintDocument';
import type { Letterhead } from '../../lib/hospital';
import type { Bill } from './inpatient-billing.api';
import { gstSummary, splitGst } from '../../lib/gst';

/** Print name of a charge: internal prefixes and order numbers dropped ("Lab: CBC (LAB/26/0001)" → "CBC"), doctor added. */
function particulars(line: { description: string; doctorName?: string | null }) {
  const name = line.description.replace(/^(Lab|Imaging):\s*/i, '').replace(/\s*\((?:LAB|RAD|SURG|ER|IP|OP)\/[^)]*\)\s*$/i, '').trim();
  return line.doctorName && !name.toLowerCase().includes(line.doctorName.toLowerCase()) ? `${name} | ${line.doctorName}` : name;
}

const money = (value: number | undefined) => new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value ?? 0);

/**
 * Inpatient (BHT) bill. Holds only this admission's bed-side charges: room, services, professional fees and ward
 * medicines. OP consultations and OP pharmacy bills are billed separately and never appear here.
 */
export function InpatientBillSheet({ bill, letterhead }: { bill: Bill; letterhead: Letterhead | null }) {
  const final = bill.account.status === 'finalized';
  const active = bill.lines.filter((line) => line.status === 'active');
  // GST columns only if some line is taxable (e.g. non-ICU room above ₹5,000/day); amounts include GST.
  const gst = gstSummary(active.map((l) => ({ amount: l.amount, gstRate: l.gstRate })));
  const taxable = gst.length > 0;
  // Group by bill heading when the server sends them; older servers only send categories.
  const groups = bill.byHead
    ? bill.byHead.map((h) => ({ key: h.head, label: h.label, amount: h.amount, lines: active.filter((line) => line.head === h.head) }))
    : bill.byCategory.filter((c) => c.amount > 0).map((c) => ({ key: c.category, label: c.label, amount: c.amount, lines: active.filter((line) => line.category === c.category) }));
  return <article className="print-sheet ip-bill">
    <PrintLetterhead letterhead={letterhead} title={final ? 'Inpatient Final Bill' : 'Inpatient Interim Bill'} />
    <section className="print-info">
      <div><span>UHID: </span><strong>{bill.admission.mrdNumber}</strong></div>
      <div><span>Name: </span><strong>{bill.admission.patientName}</strong></div>
      <div><span>{bill.kind === 'er' ? 'ER No: ' : 'IP / BHT No: '}</span><strong>{bill.admission.admissionNumber}</strong></div>
      <div><span>{bill.kind === 'er' ? 'Department: ' : 'Ward / Bed: '}</span><strong>{bill.kind === 'er' ? 'Emergency' : `${bill.admission.wardName} / ${bill.admission.bedNumber}`}</strong></div>
      <div><span>{bill.kind === 'er' ? 'Arrived: ' : 'Admitted: '}</span><strong>{formatPrintDate(bill.admission.admittedAt || bill.admission.admittedOn)}</strong></div>
      <div><span>Discharged: </span><strong>{bill.admission.dischargedAt || bill.admission.dischargedOn ? formatPrintDate(bill.admission.dischargedAt || bill.admission.dischargedOn) : 'In ward'}</strong></div>
      {bill.admission.doctorName ? <div><span>Consultant: </span><strong>{bill.admission.doctorName}</strong></div> : null}
      {bill.invoice ? <div><span>Invoice No: </span><strong>{bill.invoice.invoiceNumber}</strong></div> : null}
      <div><span>Bill date: </span><strong>{formatPrintDate(final && bill.account.finalizedAt ? bill.account.finalizedAt : new Date())}</strong></div>
    </section>

    <h2>Charge details</h2>
    {/* Hospital-style detail: section heading, "Item | Doctor", date, qty, rate, amount; numbers run on across sections. */}
    <table className="ip-bill__detail">
      <thead><tr><th style={{ width: 28 }}>#</th><th>Particulars</th><th style={{ width: 86 }}>Date</th><th className="num" style={{ width: 40 }}>Qty</th><th className="num">{taxable ? 'Rate excl. GST' : 'Unit rate'}</th>{taxable ? <><th className="num">GST %</th><th className="num">GST</th></> : null}<th className="num">Amount (₹)</th></tr></thead>
      <tbody>
        {groups.map((category, gi) => {
          const before = groups.slice(0, gi).reduce((n, g) => n + g.lines.length, 0);
          return [
            <tr key={`h-${category.key}`} className="ip-bill__group"><td colSpan={taxable ? 8 : 6}><span className="ip-bill__section">{category.label}</span></td></tr>,
            ...category.lines.map((line, i) => { const g = splitGst(line.amount, line.gstRate); return <tr key={line.id}>
              <td>{before + i + 1}.</td>
              <td>{particulars(line)}</td>
              <td className="ip-bill__date">{formatPrintDate(line.chargeDate)}</td>
              <td className="num">{line.quantity}</td>
              <td className="num">{money(taxable ? g.taxable / (line.quantity || 1) : line.unitPrice)}</td>
              {taxable ? <><td className="num">{line.gstRate ? `${line.gstRate}%` : 'Exempt'}</td><td className="num">{money(g.gst)}</td></> : null}
              <td className="num">{money(line.amount)}</td>
            </tr>; }),
            <tr key={`s-${category.key}`} className="ip-bill__subtotal"><td colSpan={taxable ? 7 : 5} className="num"><strong>Total</strong></td><td className="num"><span className="ip-bill__section-total">{money(category.amount)}</span></td></tr>,
          ];
        })}
        {active.length === 0 ? <tr><td colSpan={taxable ? 8 : 6}>No charges posted.</td></tr> : null}
      </tbody>
    </table>

    {bill.treatmentPackage && bill.lines.some((l) => l.status === 'in_package') ? <section className="ip-bill__package">
      <h3>Included in the package “{bill.treatmentPackage.name}” (not charged separately)</h3>
      <p>{bill.lines.filter((l) => l.status === 'in_package').map((l) => `${new Date(`${l.chargeDate}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })} ${l.description}${l.quantity !== 1 ? ` × ${l.quantity}` : ''}`).join('; ')}</p>
    </section> : null}

    <table className="ip-bill__totals">
      <tbody>
        <tr><td>Gross amount</td><td className="num">{money(bill.totals.gross)}</td></tr>
        {bill.totals.discount ? <tr><td>Less discount</td><td className="num">- {money(bill.totals.discount)}</td></tr> : null}
        {bill.totals.tax ? <tr><td>Add tax</td><td className="num">{money(bill.totals.tax)}</td></tr> : null}
        <tr><td><strong>Net bill amount</strong></td><td className="num"><strong>₹ {money(bill.totals.net)}</strong></td></tr>
        <tr><td>Less advances received</td><td className="num">- {money(bill.totals.advances)}</td></tr>
        <tr className="ip-bill__due"><td><strong>{bill.totals.balanceDue < 0 ? 'Refund due to patient' : 'Balance payable'}</strong></td><td className="num"><strong>₹ {money(Math.abs(bill.totals.balanceDue))}</strong></td></tr>
      </tbody>
    </table>
    <div className="ip-bill__tail">
    {!final ? <p><small>Interim bill: charges up to the time of printing. The final bill is issued at discharge.</small></p> : null}
    <p><small>{taxable ? 'Amounts include GST where shown. ' : ''}Healthcare services (consultation, nursing, ICU, procedures, investigations and in-patient treatment) are exempt from GST.</small></p>

    <div className="print-signature">
      <div>Patient / attendant signature</div>
      <div>Billing officer</div>
    </div>
    <footer className="print-footer"><span>{letterhead?.hospitalName || 'Medora'} · {bill.admission.admissionNumber}</span><span>Printed {formatPrintDate(new Date(), true)}</span></footer>
    </div>
  </article>;
}
