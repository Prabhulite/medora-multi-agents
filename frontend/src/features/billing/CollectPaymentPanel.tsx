import { useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { getErrorMessage } from '../../lib/api';
import { billingApi, type BillingInvoice } from './billing.api';
import { PatientBillPanel } from './PatientBillPanel';
import './QuickTestBill.css';

const inr = (v: number) => `₹ ${v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Take payment on a bill that still has a balance (e.g. a vaccination or lab bill not paid at the time), then print
 * the receipt. Used from the vaccination list and the OPD bill history.
 */
export function CollectPaymentPanel({ invoiceId, invoiceNumber, patientId, patientName, balance, onClose, onDone }: {
  invoiceId: number; invoiceNumber: string; patientId: number; patientName: string; balance: number; onClose: () => void; onDone: (message: string) => void;
}) {
  const [amount, setAmount] = useState(balance.toFixed(2));
  const [method, setMethod] = useState<'cash' | 'upi' | 'card' | 'bank_transfer'>('cash');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState<BillingInvoice | null>(null);

  const save = async () => {
    const value = Math.round(Number(amount) * 100) / 100;
    if (!(value > 0)) { setError('Enter the amount received'); return; }
    if (value > balance + 0.009) { setError(`The balance is only ${inr(balance)}`); return; }
    setBusy(true); setError('');
    try {
      // The bill is found by its number if the id did not come with the list.
      const id = Number.isFinite(invoiceId) && invoiceId > 0 ? invoiceId : (await billingApi.listInvoices(patientId)).find((row) => row.invoiceNumber === invoiceNumber)?.id;
      if (!id) throw new Error(`Bill ${invoiceNumber} not found`);
      await billingApi.recordPayment({ invoiceId: id, amount: value, method, reference: reference.trim() || `Quick bill ${invoiceNumber}` });
      const fresh = (await billingApi.listInvoices(patientId).catch(() => [])).find((row) => row.id === id);
      if (fresh) setReceipt(fresh); else onDone(`${inr(value)} received on ${invoiceNumber}.`);
    } catch (err) { setError(err instanceof Error && !('isAxiosError' in err) ? err.message : getErrorMessage(err, 'Unable to record the payment')); setBusy(false); }
  };

  if (receipt) return <PatientBillPanel invoice={receipt} onClose={() => onDone(`Payment saved on ${invoiceNumber}.`)} autoPrint />;

  return <Modal open title={`Collect payment · ${invoiceNumber}`} onClose={onClose} footer={<>
    <Button variant="secondary" onClick={onClose}>Cancel</Button>
    <Button loading={busy} onClick={() => void save()}>Save &amp; print receipt</Button>
  </>}>
    <div className="qtb">
      <div className="qtb__picked"><div><strong>{patientName}</strong><small>Bill {invoiceNumber} · balance {inr(balance)}</small></div></div>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div className="qtb__payrow" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
        <input type="number" min="0.01" max={balance} step="0.01" value={amount} aria-label="Amount received" onChange={(e) => setAmount(e.target.value)} />
        <select value={method} aria-label="Paid by" onChange={(e) => setMethod(e.target.value as typeof method)}><option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option><option value="bank_transfer">Bank transfer</option></select>
        <input placeholder="Reference (optional)" maxLength={100} value={reference} aria-label="Reference" onChange={(e) => setReference(e.target.value)} />
      </div>
      <p className="qtb__muted">Part payment is fine: the rest stays as balance due.</p>
    </div>
  </Modal>;
}
