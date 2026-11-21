import { PrintLetterhead, formatPrintDate } from '../../components/print/PrintDocument';
import type { Letterhead } from '../../lib/hospital';
import type { Bill } from './inpatient-billing.api';

const money = (value: number | undefined) => new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value ?? 0);

/**
 * Inpatient (BHT) bill. Holds only this admission's bed-side charges: room, services, professional fees and ward
 * medicines. OP consultations and OP pharmacy bills are billed separately and never appear here.
 */
export function InpatientBillSheet({ bill, letterhead }: { bill: Bill; letterhead: Letterhead | null }) {
  const final = bill.account.status === 'finalized';
  const active = bill.lines.filter((line) => line.status === 'active');
  const categories = bill.byCategory.filter((c) => c.amount > 0);
  return <article className="print-sheet ip-bill">
    <PrintLetterhead letterhead={letterhead} title={final ? 'Inpatient Final Bill' : 'Inpatient Interim Bill'} />
    <section className="print-info">
      <div><span>UHID: </span><strong>{bill.admission.mrdNumber}</strong></div>
      <div><span>Name: </span><strong>{bill.admission.patientName}</strong></div>
      <div><span>IP / BHT No: </span><strong>{bill.admission.admissionNumber}</strong></div>
      <div><span>Ward / Bed: </span><strong>{bill.admission.wardName} / {bill.admission.bedNumber}</strong></div>
      <div><span>Admitted: </span><strong>{formatPrintDate(bill.admission.admittedAt || bill.admission.admittedOn)}</strong></div>
      <div><span>Discharged: </span><strong>{bill.admission.dischargedAt || bill.admission.dischargedOn ? formatPrintDate(bill.admission.dischargedAt || bill.admission.dischargedOn) : 'In ward'}</strong></div>
      {bill.admission.doctorName ? <div><span>Consultant: </span><strong>{bill.admission.doctorName}</strong></div> : null}
      {bill.invoice ? <div><span>Invoice No: </span><strong>{bill.invoice.invoiceNumber}</strong></div> : null}
      <div><span>Bill date: </span><strong>{formatPrintDate(new Date())}</strong></div>
    </section>

    <h2>Charges</h2>
    <table>
      <thead><tr><th style={{ width: 28 }}>#</th><th style={{ width: 90 }}>Date</th><th>Description</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Amount</th></tr></thead>
      <tbody>
        {categories.map((category) => {
          const lines = active.filter((line) => line.category === category.category);
          return [
            <tr key={`h-${category.category}`} className="ip-bill__group"><td colSpan={6}><strong>{category.label}</strong></td></tr>,
            ...lines.map((line, i) => <tr key={line.id}><td>{i + 1}</td><td>{formatPrintDate(line.chargeDate)}</td><td>{line.description}</td><td className="num">{line.quantity}</td><td className="num">{money(line.unitPrice)}</td><td className="num">{money(line.amount)}</td></tr>),
            <tr key={`s-${category.category}`} className="ip-bill__subtotal"><td colSpan={5} className="num">{category.label} total</td><td className="num"><strong>{money(category.amount)}</strong></td></tr>,
          ];
        })}
        {active.length === 0 ? <tr><td colSpan={6}>No charges posted.</td></tr> : null}
      </tbody>
    </table>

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
    {!final ? <p><small>Interim bill: charges up to the time of printing. The final bill is issued at discharge.</small></p> : null}

    <div className="print-signature">
      <div>Patient / attendant signature</div>
      <div>Billing officer</div>
    </div>
    <footer className="print-footer"><span>{letterhead?.hospitalName || 'VRSI'} · {bill.admission.admissionNumber}</span><span>Printed {formatPrintDate(new Date(), true)}</span></footer>
  </article>;
}
