import { useEffect, useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { api, getErrorMessage } from '../../lib/api';
import { billingApi, type BillingInvoice } from '../billing/billing.api';
import { PatientBillPanel } from '../billing/PatientBillPanel';
import type { SurgeryCase } from './surgery.api';
import '../billing/QuickTestBill.css';

const inr = (v: number) => `₹ ${v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Advance before a surgery. Admitted patient: recorded on the inpatient bill (taken off the final bill). Day-care
 * patient: an advance receipt is printed now, and the surgery bill later shows "Less advance paid".
 */
export function SurgeryAdvancePanel({ surgery, onClose, onDone }: { surgery: SurgeryCase; onClose: () => void; onDone: (message: string) => void }) {
  const [admission, setAdmission] = useState<{ id: number; admissionNumber: string } | null | undefined>(undefined);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<'cash' | 'card' | 'upi' | 'bank_transfer' | 'cheque'>('cash');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState<BillingInvoice | null>(null);
  const name = [surgery.patient.firstName, surgery.patient.middleName, surgery.patient.lastName].filter(Boolean).join(' ');

  useEffect(() => {
    api.get<{ data: Array<{ id: number; admissionNumber: string; mrdNumber: string }> }>('/inpatient-billing/admissions', { params: { search: surgery.patient.mrdNumber, status: 'active' } })
      .then((r) => { const mine = r.data.data.find((a) => a.mrdNumber === surgery.patient.mrdNumber); setAdmission(mine ? { id: mine.id, admissionNumber: mine.admissionNumber } : null); })
      .catch(() => setAdmission(null));
  }, [surgery.patient.mrdNumber]);

  const save = async () => {
    const value = Math.round(Number(amount) * 100) / 100;
    if (!(value > 0)) { setError('Enter the advance amount'); return; }
    setBusy(true); setError('');
    try {
      if (admission) {
        // The reference ties the advance to this surgery (shown on the surgery list).
        await api.post(`/inpatient-billing/admissions/${admission.id}/advances`, { amount: value, method, reference: `Surgery advance ${surgery.caseNumber}` });
        onDone(`Advance ${inr(value)} recorded on ${admission.admissionNumber}'s inpatient bill. It is taken off the final bill.`);
        return;
      }
      if (method === 'cheque') { setError('For a day-care advance use cash, card, UPI or bank transfer'); setBusy(false); return; }
      const invoice = await billingApi.createInvoice({
        patientId: surgery.patientId, dueDate: null,
        notes: `Surgery advance | Case: ${surgery.caseNumber} | Procedure: ${surgery.procedure}`,
        items: [{ chargeId: null, description: `Advance for surgery – ${surgery.procedure}`, quantity: 1, unitPrice: value, section: 'Advance' }],
      });
      await billingApi.recordPayment({ invoiceId: invoice.id, amount: value, method, reference: reference.trim() || `Quick bill ${invoice.invoiceNumber}` });
      const fresh = (await billingApi.listInvoices(surgery.patientId).catch(() => [])).find((row) => row.id === invoice.id);
      setReceipt(fresh ?? invoice);
    } catch (err) { setError(getErrorMessage(err, 'Unable to save the advance')); setBusy(false); }
  };

  if (receipt) return <PatientBillPanel invoice={receipt} onClose={() => onDone(`Advance receipt ${receipt.invoiceNumber} saved. The surgery bill will take it off.`)} autoPrint />;

  return <Modal open title={`Advance · ${surgery.caseNumber}`} onClose={onClose} footer={<>
    <Button variant="secondary" onClick={onClose}>Cancel</Button>
    <Button loading={busy} disabled={admission === undefined} onClick={() => void save()}>{admission ? 'Record advance' : 'Save & print receipt'}</Button>
  </>}>
    <div className="qtb">
      <div className="qtb__picked"><div><strong>{name}</strong><small>UHID {surgery.patient.mrdNumber} · {surgery.procedure} · {new Date(surgery.plannedStart).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</small></div></div>
      {admission === undefined ? <p className="qtb__muted">Checking whether the patient is admitted…</p>
        : admission ? <Alert tone="info">Admitted ({admission.admissionNumber}): the advance goes on the inpatient bill and is taken off at discharge.</Alert>
          : <Alert tone="info">Day-care: an advance receipt is printed now; the surgery bill takes it off later.</Alert>}
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div className="qtb__payrow" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
        <input type="number" min="1" step="0.01" placeholder="Advance amount (₹)" value={amount} aria-label="Advance amount" onChange={(e) => setAmount(e.target.value)} />
        <select value={method} aria-label="Paid by" onChange={(e) => setMethod(e.target.value as typeof method)}><option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option><option value="bank_transfer">Bank transfer</option>{admission ? <option value="cheque">Cheque</option> : null}</select>
        <input placeholder="Reference (optional)" maxLength={100} value={reference} aria-label="Reference" onChange={(e) => setReference(e.target.value)} />
      </div>
      {surgery.advancePaid ? <p className="qtb__muted">Already paid for this surgery: {inr(surgery.advancePaid)}.</p> : null}
    </div>
  </Modal>;
}
