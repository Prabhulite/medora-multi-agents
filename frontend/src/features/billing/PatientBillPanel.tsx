import { useEffect, useState } from 'react';
import { PrintDocument, printThen } from '../../components/print/PrintDocument';
import { Button } from '../../components/ui/Button';
import { useLetterhead } from '../../lib/hospital';
import type { BillingInvoice } from './billing.api';
import { OpBillSheet } from './OpBillSheet';
import { pharmacyApi, type PharmacyBill } from '../pharmacy/pharmacy.api';
import { PharmacyBillSheet } from '../pharmacy/PharmacyBillSheet';

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

/** Bill summary with a letterhead print. `autoPrint` opens the print dialog as soon as the letterhead has loaded. */
export function PatientBillPanel({ invoice, onClose, autoPrint = false }: { invoice: BillingInvoice; onClose: () => void; autoPrint?: boolean }) {
  const letterhead = useLetterhead();
  const [printing, setPrinting] = useState(autoPrint);
  // Bills made at the pharmacy counter reprint with HSN, GST, batch and expiry.
  const [pharmacyBill, setPharmacyBill] = useState<PharmacyBill | null>(null);
  useEffect(() => { if (!invoice.notes?.startsWith('Pharmacy bill')) return; let active = true; pharmacyApi.pharmacyBill(invoice.id).then((b) => { if (active) setPharmacyBill(b); }).catch(() => undefined); return () => { active = false; }; }, [invoice.id, invoice.notes]);
  // Print once the letterhead copy is in the page, then take it out again.
  useEffect(() => {
    if (!printing) return;
    // Wait briefly for the letterhead (logo, GSTIN) so the copy is complete; print anyway after 3 s.
    const timer = window.setTimeout(() => { printThen(() => setPrinting(false)); }, letterhead ? 150 : 3000);
    return () => window.clearTimeout(timer);
  }, [printing, letterhead]);

  return <div className="billing-modal-backdrop" role="presentation" onClick={onClose}>
    <section className="billing-modal billing-patient-bill" role="dialog" aria-modal="true" aria-labelledby="patient-bill-title" onClick={(event) => event.stopPropagation()}>
      <div className="billing-form">
        <header><h2 id="patient-bill-title">Patient bill</h2><p>Invoice {invoice.invoiceNumber} · {invoice.invoiceDate ? new Date(invoice.invoiceDate).toLocaleDateString('en-IN') : ''}</p></header>
        <div><strong>{invoice.patientName}</strong><br />UHID {invoice.patientMrdNumber}</div>
        <table className="billing-patient-bill__items"><thead><tr><th>Service / item</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead><tbody>
          {invoice.items?.map((item, index) => <tr key={item.id ?? index}><td>{item.description}</td><td>{item.quantity}</td><td>{money.format(item.unitPrice)}</td><td>{money.format(item.total ?? item.quantity * item.unitPrice)}</td></tr>)}
        </tbody></table>
        <div className="billing-patient-bill__totals"><div><span>Total</span><strong>{money.format(Number(invoice.totalAmount ?? 0))}</strong></div><div><span>Received</span><strong>{money.format(Number(invoice.paidAmount ?? 0))}</strong></div><div><span>Balance</span><strong>{money.format(Number(invoice.balanceAmount ?? 0))}</strong></div></div>
        {invoice.notes && <p>Notes: {invoice.notes}</p>}
        <div className="billing-modal__footer billing-patient-bill__actions"><Button variant="secondary" onClick={onClose}>Close</Button><Button onClick={() => setPrinting(true)}>Print bill</Button></div>
      </div>
    </section>
    {printing ? <PrintDocument>{pharmacyBill ? <PharmacyBillSheet bill={pharmacyBill} letterhead={letterhead} /> : <OpBillSheet invoice={invoice} letterhead={letterhead} />}</PrintDocument> : null}
  </div>;
}
