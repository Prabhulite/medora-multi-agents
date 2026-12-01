import axios from 'axios';
import { useEffect, useRef, useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { getErrorMessage } from '../../lib/api';
import { inpatientApi, type Admission, type MedicationAdministration, type MedicationOrder, type ScannedMedicine } from './inpatient.api';

const norm = (value: string) => value.trim().replace(/^\][A-Za-z]\d/, '').replace(/\s+/g, '').toUpperCase();
const reasonOf = (err: unknown): string | undefined => (axios.isAxiosError(err) ? (err.response?.data as { details?: { reason?: string } } | undefined)?.details?.reason : undefined);

type ScanState = { value: string; ok: boolean; message: string } | null;

/**
 * Giving medicines on the ward. Scan first: the patient's wristband, then the medicine pack — the right order is picked
 * by itself, and a wrong patient or a medicine that is not ordered is stopped. A USB/Bluetooth scanner types the code
 * and presses Enter; the code can also be typed. Not scanning is allowed with a reason (or required, by hospital policy).
 */
export function MedicationAdministrationPanel({ admission, onClose }: { admission: Admission; onClose: () => void }) {
  const [orders, setOrders] = useState<MedicationOrder[]>([]);
  const [records, setRecords] = useState<MedicationAdministration[]>([]);
  const [prescriptionId, setPrescriptionId] = useState('');
  const [outcome, setOutcome] = useState<MedicationAdministration['outcome']>('given');
  const [doseGiven, setDoseGiven] = useState('');
  const [route, setRoute] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [patientScan, setPatientScan] = useState<ScanState>(null);
  const [medicineScan, setMedicineScan] = useState<ScanState & { medicine?: ScannedMedicine } | null>(null);
  const [patientInput, setPatientInput] = useState('');
  const [medicineInput, setMedicineInput] = useState('');
  const [skipReason, setSkipReason] = useState('');
  const [earlyWarning, setEarlyWarning] = useState('');
  const patientRef = useRef<HTMLInputElement>(null);
  const medicineRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    Promise.all([inpatientApi.medicationOrders(admission.id), inpatientApi.medicationAdministrations(admission.id)])
      .then(([orderRows, recordRows]) => { if (active) { setOrders(orderRows); setRecords(recordRows); } })
      .catch((err) => { if (active) setError(getErrorMessage(err, 'Unable to load medication record')); });
    patientRef.current?.focus();
    return () => { active = false; };
  }, [admission.id]);

  const selectedOrder = orders.find((item) => String(item.id) === prescriptionId);
  const bothScanned = Boolean(patientScan?.ok && medicineScan?.ok);

  const scanPatient = () => {
    const value = patientInput.trim();
    if (!value) return;
    const ok = norm(value) === norm(admission.admissionNumber) || (Boolean(admission.patientMrdNumber) && norm(value) === norm(admission.patientMrdNumber));
    setPatientScan({ value, ok, message: ok ? `${admission.patientName} confirmed` : 'WRONG PATIENT — this wristband is not this admission. Stop and check.' });
    setPatientInput('');
    if (ok) medicineRef.current?.focus();
  };

  const scanMedicine = async () => {
    const value = medicineInput.trim();
    if (!value) return;
    setMedicineInput('');
    try {
      const medicine = await inpatientApi.scanMedicine(value);
      const order = orders.find((o) => o.medicationId === medicine.id);
      if (!order) { setMedicineScan({ value, ok: false, medicine, message: `WRONG MEDICINE — ${medicine.brandName} is not ordered for this patient.` }); return; }
      setPrescriptionId(String(order.id)); setOutcome('given'); setRoute(''); setEarlyWarning('');
      if (!doseGiven) setDoseGiven(order.dosage ?? '');
      setMedicineScan({ value, ok: true, medicine, message: `${medicine.brandName} matches the order (${order.dosage || 'dose'} · ${order.frequency || ''})` });
    } catch {
      setMedicineScan({ value, ok: false, message: 'This barcode is not on the medicine list. Check the pack, or add its barcode in Price List.' });
    }
  };

  const resetScans = () => { setPatientScan(null); setMedicineScan(null); setSkipReason(''); setEarlyWarning(''); patientRef.current?.focus(); };

  const record = async (confirmEarly = false) => {
    setSaving(true); setError(''); setNotice('');
    try {
      await inpatientApi.addMedicationAdministration(admission.id, {
        prescriptionId: Number(prescriptionId), outcome, doseGiven: outcome === 'given' ? doseGiven : undefined,
        route: outcome === 'given' ? route || selectedOrder?.route : undefined, notes: notes || undefined,
        patientScan: patientScan?.ok ? patientScan.value : null, medicineScan: medicineScan?.ok ? medicineScan.value : null,
        scanSkipReason: bothScanned ? null : skipReason.trim() || null, confirmEarly,
      });
      setRecords(await inpatientApi.medicationAdministrations(admission.id));
      setNotice(`${selectedOrder?.medicineName ?? 'Medicine'} recorded as ${outcome}${bothScanned && outcome === 'given' ? ' (barcode verified)' : ''}.`);
      setDoseGiven(''); setRoute(''); setNotes(''); setPrescriptionId(''); setMedicineScan(null); setSkipReason(''); setEarlyWarning('');
      medicineRef.current?.focus();
    } catch (err) {
      if (reasonOf(err) === 'DOSE_TOO_SOON') setEarlyWarning(getErrorMessage(err, 'This dose looks too early.'));
      else setError(getErrorMessage(err, 'Unable to record medication'));
    } finally { setSaving(false); }
  };

  const submit = (event: React.FormEvent<HTMLFormElement>) => { event.preventDefault(); void record(false); };
  const scanClass = (s: ScanState) => (s ? (s.ok ? 'mar-scan__result mar-scan__result--ok' : 'mar-scan__result mar-scan__result--bad') : 'mar-scan__result');

  return <div className="inpatient-modal-backdrop" role="presentation" onClick={onClose}><section className="inpatient-modal" role="dialog" aria-modal="true" aria-labelledby="medication-record-title" onClick={(event) => event.stopPropagation()}>
    <div className="inpatient-modal__header"><div><span className="inpatient-eyebrow">MEDICATION ADMINISTRATION</span><h2 id="medication-record-title">{admission.patientName}</h2><p>{admission.admissionNumber} · {admission.patientMrdNumber}</p></div><button type="button" onClick={onClose} aria-label="Close medication record">×</button></div>
    {error && <Alert tone="error">{error}</Alert>}
    {notice && <Alert tone="success">{notice}</Alert>}
    {admission.status === 'admitted' && <>
      <div className="mar-scan" aria-label="Barcode check">
        <div className="mar-scan__step">
          <label htmlFor="mar-patient-scan"><span className="mar-scan__num">1</span> Scan wristband</label>
          <input id="mar-patient-scan" ref={patientRef} value={patientInput} autoComplete="off" placeholder="Scan or type the wristband code" onChange={(e) => setPatientInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); scanPatient(); } }} />
          <p className={scanClass(patientScan)} role="status">{patientScan ? patientScan.message : 'Waiting for scan'}</p>
        </div>
        <div className="mar-scan__step">
          <label htmlFor="mar-medicine-scan"><span className="mar-scan__num">2</span> Scan medicine</label>
          <input id="mar-medicine-scan" ref={medicineRef} value={medicineInput} autoComplete="off" disabled={!patientScan?.ok} placeholder={patientScan?.ok ? 'Scan the medicine pack' : 'Scan the wristband first'} onChange={(e) => setMedicineInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void scanMedicine(); } }} />
          <p className={scanClass(medicineScan)} role="status">{medicineScan ? medicineScan.message : 'Waiting for scan'}</p>
        </div>
        {patientScan || medicineScan ? <button type="button" className="mar-scan__reset" onClick={resetScans}>Start again</button> : null}
      </div>
      <form onSubmit={submit}>
        <div className="inpatient-form-grid">
          <Select label="Active prescription" required value={prescriptionId} onChange={(event) => { setPrescriptionId(event.target.value); setRoute(''); setEarlyWarning(''); if (medicineScan?.ok) setMedicineScan(null); }} options={[{ value: '', label: 'Select prescription (or scan the medicine)' }, ...orders.map((item) => ({ value: item.id, label: `${item.medicineName} · ${item.dosage || 'dose unspecified'} · ${item.frequency || 'frequency unspecified'}` }))]} />
          <Select label="Outcome" value={outcome} onChange={(event) => setOutcome(event.target.value as MedicationAdministration['outcome'])} options={[{ value: 'given', label: 'Given' }, { value: 'withheld', label: 'Withheld' }, { value: 'refused', label: 'Refused' }]} />
          {outcome === 'given' && <><Input label="Dose given" required maxLength={80} value={doseGiven} onChange={(event) => setDoseGiven(event.target.value)} placeholder={selectedOrder?.dosage || 'e.g. 500 mg'} /><Input label="Route" maxLength={40} value={route} onChange={(event) => setRoute(event.target.value)} placeholder={selectedOrder?.route || 'oral'} /></>}
          <label className="inpatient-textarea"><span>{outcome === 'given' ? 'Notes' : 'Reason *'}</span><textarea required={outcome !== 'given'} maxLength={1000} rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
          {outcome === 'given' && prescriptionId && !bothScanned ? <label className="inpatient-textarea"><span>Not scanned — why? <em>(e.g. wristband unreadable)</em></span><textarea maxLength={300} rows={1} value={skipReason} onChange={(event) => setSkipReason(event.target.value)} /></label> : null}
        </div>
        {earlyWarning ? <div className="mar-early" role="alert"><strong>Too early?</strong> {earlyWarning}<div className="mar-early__actions"><Button type="button" variant="danger" loading={saving} onClick={() => void record(true)}>Give anyway — I confirm</Button><Button type="button" variant="ghost" onClick={() => setEarlyWarning('')}>Cancel</Button></div></div> : null}
        <div className="inpatient-modal__footer"><Button type="submit" loading={saving} disabled={!orders.length || !prescriptionId || Boolean(patientScan && !patientScan.ok) || Boolean(medicineScan && !medicineScan.ok)}>Record outcome{bothScanned && outcome === 'given' ? ' ✓ scanned' : ''}</Button></div>
      </form>
    </>}
    <div className="inpatient-observations"><h3>Administration history</h3>{records.length ? records.map((item) => <article key={item.id}><strong>{new Date(item.recordedAt).toLocaleString()}</strong><span>{item.prescription.medicineName} · {item.outcome}{item.doseGiven ? ` · ${item.doseGiven}` : ''}{item.route ? ` · ${item.route}` : ''}{item.verifiedByScan ? ' · ✓ barcode verified' : item.outcome === 'given' ? ' · not scanned' : ''}{item.earlyDoseConfirmed ? ' · early dose confirmed' : ''}</span><p>{item.notes}{item.scanSkipReason ? ` (Not scanned: ${item.scanSkipReason})` : ''}</p><small>{item.administeredBy?.fullName || 'Staff'}</small></article>) : <p>No medication outcomes recorded.</p>}</div>
  </section></div>;
}
