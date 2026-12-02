import { useEffect, useState } from 'react';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import { getErrorMessage } from '../../lib/api';
import { pharmacyApi, type InventoryBatch, type PharmacyPatientCandidate } from './pharmacy.api';

type Line = { batch: InventoryBatch; quantity: number };
type Payment = 'cash' | 'card' | 'upi' | 'bank_transfer' | 'credit';
const money = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(n);

export function DirectPharmacyBill({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [patientSearch, setPatientSearch] = useState('');
  const [patients, setPatients] = useState<PharmacyPatientCandidate[]>([]);
  const [patient, setPatient] = useState<PharmacyPatientCandidate | null>(null);
  const [medicineSearch, setMedicineSearch] = useState('');
  const [batches, setBatches] = useState<InventoryBatch[]>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [method, setMethod] = useState<Payment>('cash');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<{ invoiceNumber: string; total: number } | null>(null);
  useEffect(() => {
    if (patient || patientSearch.trim().length < 2) { setPatients([]); return; }
    let active = true; const timer = window.setTimeout(() => { pharmacyApi.patients(patientSearch.trim()).then((rows) => { if (active) setPatients(rows); }).catch((err) => { if (active) setError(getErrorMessage(err, 'Unable to search patients')); }); }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [patientSearch, patient]);
  useEffect(() => {
    if (medicineSearch.trim().length < 2) { setBatches([]); return; }
    let active = true; const timer = window.setTimeout(() => { pharmacyApi.inventoryWorklist(1, 10, medicineSearch.trim(), null).then((result) => { if (active) setBatches(result.items.filter((batch) => batch.quantity > 0 && !batch.isQuarantined)); }).catch((err) => { if (active) setError(getErrorMessage(err, 'Unable to search inventory')); }); }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [medicineSearch]);
  const total = lines.reduce((sum, line) => sum + line.batch.sellingPrice * line.quantity, 0);
  const submit = async () => {
    if (!patient || !lines.length || saving) return;
    setSaving(true); setError('');
    try {
      const result = await pharmacyApi.createDirectBill({ patientId: patient.id, items: lines.map((line) => ({ batchId: line.batch.id, quantity: line.quantity })), method, amountReceived: method === 'credit' ? 0 : Number(amount || 0), reference: reference.trim() || null });
      setSaved(result); onSaved();
    } catch (err) { setError(getErrorMessage(err, 'Unable to create the bill')); } finally { setSaving(false); }
  };
  return <Modal open size="lg" title="Create pharmacy bill" onClose={saving ? () => undefined : onClose} footer={saved ? <Button onClick={onClose}>Done</Button> : <><Button variant="secondary" disabled={saving} onClick={onClose}>Cancel</Button><Button loading={saving} disabled={!patient || !lines.length || lines.some((line) => !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > line.batch.quantity)} onClick={() => void submit()}>Create bill</Button></>}>
    {saved ? <p role="status">Bill <strong>{saved.invoiceNumber}</strong> created for {money(saved.total)}. Open Recent pharmacy bills to view it.</p> : <div className="direct-bill">
      <p>Select a patient and stocked medicine batches. Prices are confirmed when the bill is saved.</p>
      <label>Patient name or UHID<input value={patientSearch} onChange={(event) => { setPatient(null); setPatientSearch(event.target.value); }} placeholder="Type at least 2 characters" /></label>
      {!patient && patients.length > 0 && <label>Choose patient<select value="" onChange={(event) => { const selected = patients.find((row) => row.id === Number(event.target.value)); if (selected) { setPatient(selected); setPatientSearch(`${selected.fullName} (${selected.mrdNumber})`); } }}><option value="">Select patient</option>{patients.map((row) => <option key={row.id} value={row.id}>{row.fullName} · {row.mrdNumber}{row.admissionNumber ? ` · admitted ${row.admissionNumber}` : ''}</option>)}</select></label>}
      {patient?.admissionNumber && <p>Patient is admitted ({patient.admissionNumber}). This creates a separate pharmacy bill.</p>}
      <label>Find medicine or barcode<input value={medicineSearch} onChange={(event) => setMedicineSearch(event.target.value)} placeholder="Type at least 2 characters" /></label>
      {batches.length > 0 && <label>Choose batch<select value="" onChange={(event) => { const selected = batches.find((row) => row.id === Number(event.target.value)); if (selected && !lines.some((line) => line.batch.id === selected.id)) setLines([...lines, { batch: selected, quantity: 1 }]); }}><option value="">Select a batch</option>{batches.map((row) => <option key={row.id} value={row.id}>{row.medicationName} · {row.batchNumber} · expires {row.expiryDate?.slice(0, 10)} · {row.quantity} available · {money(row.sellingPrice)}</option>)}</select></label>}
      {lines.length > 0 && <div className="dash-table-wrap"><table className="dash-table"><thead><tr><th>Medicine / batch</th><th>Qty</th><th>Rate</th><th>Amount</th><th /></tr></thead><tbody>{lines.map((line) => <tr key={line.batch.id}><td>{line.batch.medicationName} · {line.batch.batchNumber}</td><td><input aria-label={`Quantity of ${line.batch.medicationName}`} type="number" min="1" max={line.batch.quantity} value={line.quantity} onChange={(event) => setLines(lines.map((item) => item.batch.id === line.batch.id ? { ...item, quantity: Number(event.target.value) } : item))} /></td><td>{money(line.batch.sellingPrice)}</td><td>{money(line.batch.sellingPrice * line.quantity)}</td><td><button type="button" onClick={() => setLines(lines.filter((item) => item.batch.id !== line.batch.id))}>Remove</button></td></tr>)}</tbody></table></div>}
      <p>Estimated total: <strong>{money(total)}</strong></p>
      <label>Payment method<select value={method} onChange={(event) => setMethod(event.target.value as Payment)}><option value="cash">Cash</option><option value="card">Card</option><option value="upi">UPI</option><option value="bank_transfer">Bank transfer</option><option value="credit">Credit</option></select></label>
      {method !== 'credit' && <><label>Amount received<input type="number" min="0" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.00" /></label><small>Leave blank to record no payment and keep the balance due.</small><label>Payment reference (optional)<input maxLength={120} value={reference} onChange={(event) => setReference(event.target.value)} /></label></>}
      {error && <p role="alert" className="dash-error">{error}</p>}
    </div>}
  </Modal>;
}
