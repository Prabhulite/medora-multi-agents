import { useEffect, useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { PrintDocument, PrintLetterhead, formatPrintDate } from '../../components/print/PrintDocument';
import { getErrorMessage } from '../../lib/api';
import { useLetterhead } from '../../lib/hospital';
import { rupeesInWords } from './OpBillSheet';
import { billingApi, type PaymentReceipt } from './billing.api';

const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const inr = (value: string | number) => new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value));
const METHOD: Record<string, string> = { cash: 'Cash', card: 'Card', upi: 'UPI', bank_transfer: 'Bank transfer', insurance: 'Insurance' };
const dateTime = (value: string) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));

export function PaymentReceiptPanel({ paymentId, onClose }: { paymentId: number; onClose: () => void }) {
  const [receipt, setReceipt] = useState<PaymentReceipt | null>(null);
  const [error, setError] = useState('');
  const letterhead = useLetterhead();
  useEffect(() => {
    let active = true;
    billingApi.paymentReceipt(paymentId).then((value) => { if (active) setReceipt(value); }).catch((err) => { if (active) setError(getErrorMessage(err, 'Unable to load payment receipt')); });
    return () => { active = false; };
  }, [paymentId]);

  return <div className="billing-modal-backdrop" role="presentation" onClick={onClose}>
    <section className="billing-modal payment-receipt" role="dialog" aria-modal="true" aria-labelledby="payment-receipt-title" onClick={(event) => event.stopPropagation()}>
      <div className="billing-modal__header"><div><span className="billing-eyebrow">PAYMENT RECORD</span><h2 id="payment-receipt-title">Payment receipt</h2></div><button type="button" aria-label="Close receipt" onClick={onClose}>×</button></div>
      {error && <div className="billing-form"><Alert tone="error">{error}</Alert></div>}
      {!error && !receipt && <p className="payment-receipt__loading">Loading receipt…</p>}
      {receipt && <div className="payment-receipt__body">
        <div className="payment-receipt__heading"><strong>Payment #{receipt.paymentId}</strong><span>{dateTime(receipt.paidAt)}</span></div>
        <dl className="payment-receipt__details"><div><dt>Patient</dt><dd>{receipt.patientName}</dd></div><div><dt>UHID</dt><dd>{receipt.patientMrdNumber}</dd></div><div><dt>Invoice</dt><dd>{receipt.invoiceNumber}</dd></div><div><dt>Method</dt><dd>{receipt.method.replaceAll('_', ' ')}</dd></div>{receipt.referenceNumber && <div><dt>Reference</dt><dd>{receipt.referenceNumber}</dd></div>}</dl>
        <div className="payment-receipt__amount"><span>Received</span><strong>{currency.format(Number(receipt.amount))}</strong></div>
        {receipt.refunds.length > 0 && <><h3>Refunds against this payment</h3><ul className="payment-receipt__refunds">{receipt.refunds.map((refund) => <li key={refund.id}><span>#{refund.id} · {dateTime(refund.refundedAt)}</span><strong>{currency.format(Number(refund.amount))}</strong></li>)}</ul><div className="payment-receipt__amount"><span>Total refunded</span><strong>{currency.format(Number(receipt.totalRefunded))}</strong></div><div className="payment-receipt__amount payment-receipt__amount--net"><span>Net retained</span><strong>{currency.format(Number(receipt.netPaid))}</strong></div></>}
        <p className="payment-receipt__note">This receipt reflects the current refund status. Keep the payment ID for reconciliation.</p>
        <div className="billing-modal__footer payment-receipt__actions"><Button variant="secondary" onClick={onClose}>Close</Button><Button onClick={() => window.print()}>Print receipt</Button></div>
      </div>}
    </section>
    {receipt ? <PrintDocument><article className="print-sheet">
      <PrintLetterhead letterhead={letterhead} title={receipt.refunds.length ? 'Receipt / Refund' : 'Payment Receipt'} />
      <section className="print-info">
        <div><span>Receipt No: </span><strong>{receipt.paymentId}</strong></div>
        <div><span>Date: </span><strong>{formatPrintDate(receipt.paidAt, true)}</strong></div>
        <div><span>Bill No: </span><strong>{receipt.invoiceNumber}</strong></div>
        <div><span>UHID: </span><strong>{receipt.patientMrdNumber || '—'}</strong></div>
        <div><span>Patient: </span><strong>{receipt.patientName}</strong></div>
        <div><span>Paid by: </span><strong>{METHOD[receipt.method] ?? receipt.method}{receipt.referenceNumber && !receipt.referenceNumber.startsWith('Quick bill') ? ` (Ref ${receipt.referenceNumber})` : ''}</strong></div>
      </section>
      {receipt.items?.length ? <>
        {/* What the payment is for: the bill's items and where the bill stands. */}
        <table style={{ marginTop: 10 }}>
          <thead><tr><th style={{ width: 36 }}>#</th><th>Paid for ({receipt.billKind ? `${receipt.billKind} ` : 'bill '}{receipt.invoiceNumber})</th><th className="num">Qty</th><th className="num">Amount (₹)</th></tr></thead>
          <tbody>
            {receipt.items.map((item, i) => <tr key={i}><td>{i + 1}</td><td>{item.description}{item.section ? <small style={{ color: '#555' }}> · {item.section}</small> : null}</td><td className="num">{item.quantity}</td><td className="num">{inr(item.total)}</td></tr>)}
            <tr><td colSpan={3}><strong>Bill total</strong></td><td className="num"><strong>{inr(receipt.billTotal ?? 0)}</strong></td></tr>
          </tbody>
        </table>
      </> : null}
      <table style={{ marginTop: 10 }}>
        <thead><tr><th>Particulars</th><th>Date</th><th className="num">Amount (₹)</th></tr></thead>
        <tbody>
          {Number(receipt.paidEarlier ?? 0) > 0 ? <tr><td>Paid earlier on this bill</td><td /><td className="num">{inr(receipt.paidEarlier ?? 0)}</td></tr> : null}
          <tr><td>{receipt.items?.length ? 'Received now' : `Amount received against bill ${receipt.invoiceNumber}`} ({METHOD[receipt.method] ?? receipt.method.replaceAll('_', ' ')})</td><td>{formatPrintDate(receipt.paidAt, true)}</td><td className="num">{inr(receipt.amount)}</td></tr>
          {receipt.refunds.map((refund) => <tr key={refund.id}><td>Refund #{refund.id}</td><td>{formatPrintDate(refund.refundedAt, true)}</td><td className="num">− {inr(refund.amount)}</td></tr>)}
          <tr><td colSpan={2}><strong>{receipt.refunds.length ? 'Net amount retained' : 'Total received'}</strong></td><td className="num"><strong>₹ {inr(receipt.refunds.length ? receipt.netPaid : receipt.amount)}</strong></td></tr>
          {receipt.billBalance !== undefined ? <tr><td colSpan={2}><strong>{Number(receipt.billBalance) > 0 ? 'Balance still due on the bill' : 'Bill fully paid'}</strong></td><td className="num"><strong>{Number(receipt.billBalance) > 0 ? `₹ ${inr(receipt.billBalance)}` : '✓'}</strong></td></tr> : null}
        </tbody>
      </table>
      <p style={{ marginTop: 8 }}><strong>Amount in words:</strong> {rupeesInWords(Number(receipt.refunds.length ? receipt.netPaid : receipt.amount))}</p>
      {receipt.refunds.length ? <p><strong>Total refunded:</strong> ₹ {inr(receipt.totalRefunded)} ({rupeesInWords(Number(receipt.totalRefunded))})</p> : null}
      <div className="print-signature">
        <div>{receipt.refunds.length ? <><br /><strong>Received the refund</strong><br />Patient / attendant signature</> : <small>This is a computer generated receipt.</small>}</div>
        <div><strong>Cashier</strong><br />{letterhead?.hospitalName}</div>
      </div>
      <footer className="print-footer"><span>{letterhead?.hospitalName} · {receipt.invoiceNumber} · Receipt {receipt.paymentId}</span><span>Printed {formatPrintDate(new Date(), true)}</span></footer>
    </article></PrintDocument> : null}
  </div>;
}
