import { useEffect, useState, type ReactNode } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { api, getErrorMessage } from '../../lib/api';
import { hasPermission } from '../../lib/permissions';
import { useAuth } from '../auth/AuthContext';
import { doctorsApi, type ConsultantOption } from '../doctors/doctors.api';
import { billingApi, type BillingInvoice } from './billing.api';
import { PatientBillPanel } from './PatientBillPanel';
import { servicesApi } from '../services/services.api';
import type { ServiceMaster } from '../../types';
import './QuickTestBill.css';

/** Inpatient bill headings (keys match the server's bill heads). */
export type BillHead = 'consultation' | 'casualty' | 'nursing' | 'housekeeping' | 'consumables' | 'theatre' | 'theatre_gases' | 'surgeon' | 'anaesthetist' | 'assistant' | 'procedures' | 'equipment' | 'services';
export interface CaseBillLine { head: BillHead; description: string; quantity?: number; rate?: string; doctorId?: number | null }
type Line = { key: number; head: BillHead; description: string; quantity: string; rate: string; doctorId: string };
type PayRow = { key: number; method: 'cash' | 'card' | 'upi' | 'bank_transfer'; amount: string };

const METHODS: Array<{ value: PayRow['method']; label: string }> = [{ value: 'cash', label: 'Cash' }, { value: 'upi', label: 'UPI' }, { value: 'card', label: 'Card' }, { value: 'bank_transfer', label: 'Bank transfer' }];
/** Lines of these kinds name the doctor the fee is for. */
const DOCTOR_HEADS = new Set<BillHead>(['consultation', 'surgeon', 'anaesthetist', 'assistant']);
/** Section each line prints under on a day-care bill (like a hospital OPD bill: "Medical & Surgery", "Services"…). */
const SECTION_OF: Record<BillHead, string> = { consultation: 'Consultation', surgeon: 'Medical & Surgery', anaesthetist: 'Medical & Surgery', assistant: 'Medical & Surgery', housekeeping: 'Services', theatre: 'Medical & Surgery', theatre_gases: 'Medical & Surgery', procedures: 'Medical & Surgery', casualty: 'Emergency Services', equipment: 'Services', nursing: 'Services', consumables: 'Consumables', services: 'Services' };
/** Heading for a Services item, from its category (falls back to the bill's "Other" heading). */
const HEAD_OF_CATEGORY: Record<string, BillHead> = { consultation: 'consultation', procedure: 'procedures', procedures: 'procedures', nursing: 'nursing', emergency: 'casualty', housekeeping: 'housekeeping', other_services: 'services' };
const isPlaceholder = (s: ServiceMaster) => Boolean(s.description?.includes('placeholder price'));
const inr = (v: number) => `₹ ${v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const round2 = (v: number) => Math.round(v * 100) / 100;

export interface CaseBillProps {
  /** e.g. "Surgery bill · SURG/26/0003" */
  title: string;
  /** Case / reference number: put on every line and on the bill, and used to warn if it was billed already. */
  caseNumber: string;
  patient: { id: number; mrdNumber: string; name: string };
  subtitle: string;
  /** First part of the bill's notes; the printed title comes from it ("Surgery bill" → Surgery Bill). */
  billKind: 'Surgery bill' | 'Emergency bill';
  heads: Array<{ value: BillHead; label: string }>;
  initialLines: CaseBillLine[];
  onClose: () => void;
  onDone: (message: string) => void;
  /** Shown above the lines: gets the current lines and a way to replace them (e.g. fill from an operation's price). */
  extra?: (lines: Array<{ head: BillHead; description: string; quantity: string; rate: string; doctorId: string }>, replace: (lines: CaseBillLine[]) => void) => ReactNode;
}

/**
 * Bill for a surgery or an emergency visit. Admitted patient: the lines go on their inpatient bill (paid at discharge)
 * under the chosen headings. Not admitted: a bill is made, paid (one way or split) and printed now.
 */
export function CaseBillPanel({ title, caseNumber, patient, subtitle, billKind, heads, initialLines, onClose, onDone, extra }: CaseBillProps) {
  const { user } = useAuth();
  const [admission, setAdmission] = useState<{ id: number; admissionNumber: string } | null | undefined>(undefined);
  const [already, setAlready] = useState<string[]>([]);
  const [doctors, setDoctors] = useState<ConsultantOption[]>([]);
  const [lines, setLines] = useState<Line[]>(() => initialLines.map((l, i) => ({ key: i + 1, head: l.head, description: l.description, quantity: String(l.quantity ?? 1), rate: l.rate ?? '', doctorId: l.doctorId ? String(l.doctorId) : '' })));
  const [split, setSplit] = useState(false);
  const [pays, setPays] = useState<PayRow[]>([{ key: 1, method: 'cash', amount: '' }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<BillingInvoice | null>(null);
  // Day-care advance paid earlier for this case (advance receipts): taken off this bill.
  const [advance, setAdvance] = useState<{ amount: number; receipts: string[] }>({ amount: 0, receipts: [] });
  const label = (head: BillHead) => heads.find((h) => h.value === head)?.label ?? head;
  // Services list (same as the OP bill): pick an item and its name, price and quantity fill in.
  const [services, setServices] = useState<ServiceMaster[]>([]);
  const [svcSearch, setSvcSearch] = useState('');
  const [svcOpen, setSvcOpen] = useState(false);
  useEffect(() => { servicesApi.listActive().then(setServices).catch(() => setServices([])); }, []);
  const svcTerm = svcSearch.trim().toLowerCase();
  const svcMatches = services.filter((s) => (admission ? s.billingApplicable !== 'OP' : s.billingApplicable !== 'IP') && (!svcTerm || s.serviceName.toLowerCase().includes(svcTerm) || (s.categoryName ?? '').toLowerCase().includes(svcTerm) || s.serviceCode.toLowerCase().includes(svcTerm))).slice(0, 60);
  const pickService = (s: ServiceMaster) => {
    const wanted = HEAD_OF_CATEGORY[s.categoryCode ?? ''];
    const head = wanted && heads.some((h) => h.value === wanted) ? wanted : heads[heads.length - 1].value;
    setLines((rows) => [...rows.filter((r) => r.description.trim() || r.rate.trim()), { key: Date.now(), head, description: s.serviceName, quantity: String(s.defaultQuantity || 1), rate: String(s.defaultPrice), doctorId: '' }]);
    setSvcSearch(''); setSvcOpen(false);
  };

  // Is the patient admitted now (inpatient bill vs. a bill paid today)? Was this case billed already?
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const rows = (await api.get<{ data: Array<{ id: number; admissionNumber: string; mrdNumber: string }> }>('/inpatient-billing/admissions', { params: { search: patient.mrdNumber, status: 'active' } })).data.data;
        const mine = rows.find((r) => r.mrdNumber === patient.mrdNumber);
        if (live) setAdmission(mine ? { id: mine.id, admissionNumber: mine.admissionNumber } : null);
        if (mine) {
          const bill = (await api.get<{ data: { lines: Array<{ description: string; status: string; amount: number }> } }>(`/inpatient-billing/admissions/${mine.id}/bill`)).data.data;
          const found = bill.lines.filter((l) => l.status === 'active' && l.description.includes(caseNumber)).map((l) => `${l.description} (${inr(Number(l.amount))})`);
          if (live) setAlready(found);
        }
      } catch (err) {
        if (live) { setAdmission(null); if ((err as { response?: { status?: number } })?.response?.status !== 403) setError(getErrorMessage(err, 'Could not check whether the patient is admitted')); }
      }
      try {
        const invoices = await billingApi.listInvoices(patient.id);
        const advances = invoices.filter((i) => (i.notes || '').startsWith(`Surgery advance | Case: ${caseNumber}`) && i.status !== 'cancelled');
        if (live && advances.length) setAdvance({ amount: round2(advances.reduce((s, i) => s + Number(i.paidAmount ?? 0), 0)), receipts: advances.map((i) => i.invoiceNumber) });
        const found = invoices.filter((i) => (i.notes || '').includes(caseNumber) && !(i.notes || '').startsWith('Surgery advance')).map((i) => `${i.invoiceNumber} (${inr(Number(i.totalAmount ?? 0))})`);
        if (live && found.length) setAlready((a) => [...a, ...found]);
      } catch { /* billing view not allowed: skip the check */ }
    })();
    doctorsApi.consultants().then((d) => { if (live) setDoctors(d); }).catch(() => undefined);
    return () => { live = false; };
  }, [patient.id, patient.mrdNumber, caseNumber]);

  const amountOf = (l: Line) => round2((Number(l.quantity) || 0) * (Number(l.rate) || 0));
  const filled = lines.filter((l) => amountOf(l) > 0);
  const gross = round2(filled.reduce((s, l) => s + amountOf(l), 0));
  // An inpatient bill takes advances off at discharge; here only a day-care bill uses the advance receipts.
  const advanceUsed = admission === null ? Math.min(advance.amount, gross) : 0;
  const total = round2(gross - advanceUsed);
  const received = round2(split ? pays.reduce((s, p) => s + Math.max(0, Number(p.amount) || 0), 0) : (pays[0].amount === '' ? total : Math.max(0, Number(pays[0].amount) || 0)));
  const over = received > total + 0.009;
  const due = round2(Math.max(0, total - received));
  const setLine = (key: number, patch: Partial<Line>) => setLines((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const setPay = (key: number, patch: Partial<PayRow>) => setPays((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const canInpatient = hasPermission(user, 'inpatient_billing.manage');
  const canOp = hasPermission(user, 'billing.create');

  const save = async () => {
    setError('');
    if (!filled.length) { setError('Enter the rate for at least one line'); return; }
    if (lines.some((l) => (l.rate.trim() !== '' && !(Number(l.rate) >= 0)) || (l.quantity.trim() !== '' && !(Number(l.quantity) > 0)))) { setError('Quantity must be above 0 and rates 0 or more'); return; }
    setBusy(true);
    try {
      if (admission) {
        for (const l of filled) {
          const description = `${l.description.trim() || label(l.head)} (${caseNumber})`;
          const common = { billHead: l.head, description, quantity: Number(l.quantity), unitPrice: round2(Number(l.rate)) };
          const body = l.doctorId && DOCTOR_HEADS.has(l.head) ? { category: 'professional', doctorId: Number(l.doctorId), ...common } : { category: 'service', ...common };
          await api.post(`/inpatient-billing/admissions/${admission.id}/charges`, body);
        }
        onDone(`${filled.length} charge(s), ${inr(total)}, added to ${admission.admissionNumber}'s inpatient bill.`);
        return;
      }
      if (over) { setError(`Payment ${inr(received)} is more than the bill ${inr(total)}`); setBusy(false); return; }
      const invoice = await billingApi.createInvoice({
        patientId: patient.id, dueDate: null,
        notes: [`${billKind} | Case: ${caseNumber}`, advanceUsed > 0 ? `Advance adjusted: ₹${advanceUsed.toFixed(2)} (${advance.receipts.join(', ')})` : null].filter(Boolean).join(' | '),
        discount: advanceUsed,
        items: filled.map((l) => ({ chargeId: null, description: l.description.trim() || label(l.head), quantity: Number(l.quantity), unitPrice: round2(Number(l.rate)), section: SECTION_OF[l.head], doctorId: l.doctorId && DOCTOR_HEADS.has(l.head) ? Number(l.doctorId) : null })),
      });
      const payments = split ? pays.map((p) => ({ method: p.method, amount: round2(Math.max(0, Number(p.amount) || 0)) })).filter((p) => p.amount > 0) : received > 0 ? [{ method: pays[0].method, amount: received }] : [];
      for (const p of payments) await billingApi.recordPayment({ invoiceId: invoice.id, amount: p.amount, method: p.method, reference: `Quick bill ${invoice.invoiceNumber}` });
      const fresh = (await billingApi.listInvoices(patient.id).catch(() => [])).find((row) => row.id === invoice.id);
      setSaved(fresh ?? invoice);
    } catch (err) { setError(getErrorMessage(err, 'Unable to save the bill')); setBusy(false); }
  };

  if (saved) return <PatientBillPanel invoice={saved} onClose={() => onDone(`Bill ${saved.invoiceNumber} saved.`)} autoPrint />;
  const blocked = admission === undefined || (admission ? !canInpatient : !canOp);

  return <Modal open title={title} onClose={onClose} footer={<>
    <Button variant="secondary" onClick={onClose}>Cancel</Button>
    <Button loading={busy} disabled={blocked || !filled.length || (!admission && over)} onClick={() => void save()}>{admission ? 'Add to inpatient bill' : 'Save & print bill'}</Button>
  </>}>
    <div className="qtb">
      <div className="qtb__picked"><div><strong>{patient.name}</strong><small>UHID {patient.mrdNumber} · {subtitle}</small></div></div>
      {admission === undefined ? <p className="qtb__muted">Checking whether the patient is admitted…</p>
        : admission ? <Alert tone="info">Admitted ({admission.admissionNumber}): these charges go on the inpatient bill and are paid at discharge.</Alert>
          : <Alert tone="info">Not admitted: a bill is made now and printed.</Alert>}
      {admission && !canInpatient ? <Alert tone="warning">You can't add charges to inpatient bills. Ask billing staff to do it.</Alert> : null}
      {admission === null && !canOp ? <Alert tone="warning">You can't make bills. Ask the cashier to do it.</Alert> : null}
      {already.length ? <Alert tone="warning">Already billed for {caseNumber}: {already.join(', ')}. Add only what is missing.</Alert> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}

      {extra ? extra(lines, (next) => setLines(next.map((l, i) => ({ key: Date.now() + i, head: l.head, description: l.description, quantity: String(l.quantity ?? 1), rate: l.rate ?? '', doctorId: l.doctorId ? String(l.doctorId) : '' })))) : null}
      <div className="qtb__search" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSvcOpen(false); }}>
        <input type="search" placeholder="Pick from Services, e.g. dressing, OT charges, oxygen" value={svcSearch} aria-label="Pick from Services" role="combobox" aria-expanded={svcOpen}
          onChange={(e) => { setSvcSearch(e.target.value); setSvcOpen(true); }} onFocus={() => setSvcOpen(true)} onClick={() => setSvcOpen(true)} onKeyDown={(e) => { if (e.key === 'Escape') setSvcOpen(false); }} />
        <span className="qtb__caret" aria-hidden="true">▾</span>
        {svcOpen ? <div className="qtb__dropdown" role="listbox">{svcMatches.length ? <div className="qtb__options">{svcMatches.map((s) => isPlaceholder(s)
          ? <button type="button" role="option" aria-selected={false} key={s.id} disabled title="Set the price in Services first"><span>{s.serviceName}<small>{s.categoryName} · price not set</small></span><strong>—</strong></button>
          : <button type="button" role="option" aria-selected={false} key={s.id} onClick={() => pickService(s)}><span>{s.serviceName}<small>{s.categoryName}</small></span><strong>{inr(Number(s.defaultPrice))}</strong></button>)}</div>
          : <p className="qtb__muted">{services.length ? 'Nothing matches. Type the line below instead.' : 'No services set up yet (Services screen).'}</p>}</div> : null}
      </div>
      <div className="qtb__lines"><table>
        <thead><tr><th>Charge</th><th>Description</th><th>Doctor</th><th className="num">Qty</th><th className="num">Rate (₹)</th><th className="num">Amount</th><th aria-label="Remove" /></tr></thead>
        <tbody>{lines.map((l) => <tr key={l.key}>
          <td><select className="qtb__cell-select" value={l.head} aria-label="Charge type" onChange={(e) => setLine(l.key, { head: e.target.value as BillHead })}>{heads.map((h) => <option key={h.value} value={h.value}>{h.label}</option>)}</select></td>
          <td><input className="qtb__cell-input" value={l.description} maxLength={180} aria-label="Description" onChange={(e) => setLine(l.key, { description: e.target.value })} /></td>
          <td>{DOCTOR_HEADS.has(l.head)
            ? <select className="qtb__cell-select" value={l.doctorId} aria-label="Doctor" onChange={(e) => setLine(l.key, { doctorId: e.target.value })}><option value="">—</option>{doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
            : <span className="qtb__muted">—</span>}</td>
          <td className="num"><input className="qtb__qty" type="number" min="0.5" step="0.5" value={l.quantity} aria-label={`Quantity for ${l.description}`} onChange={(e) => setLine(l.key, { quantity: e.target.value })} /></td>
          <td className="num"><input type="number" min="0" step="0.01" value={l.rate} placeholder="0" aria-label={`Rate for ${l.description}`} onChange={(e) => setLine(l.key, { rate: e.target.value })} /></td>
          <td className="num">{amountOf(l) > 0 ? inr(amountOf(l)) : '—'}</td>
          <td><button type="button" className="qtb__x" aria-label="Remove line" onClick={() => setLines((rows) => rows.filter((r) => r.key !== l.key))}>×</button></td>
        </tr>)}</tbody>
      </table>
      <button type="button" className="qtb__addpay" style={{ marginTop: 8 }} onClick={() => setLines((rows) => [...rows, { key: Date.now(), head: heads[heads.length - 1].value, description: '', quantity: '1', rate: '', doctorId: '' }])}>+ Add line</button></div>

      <div className="qtb__money">
        <div className="qtb__totals">{advanceUsed > 0 ? <><div><span>Charges</span><strong>{inr(gross)}</strong></div><div><span>Less advance paid ({advance.receipts.join(', ')})</span><strong>− {inr(advanceUsed)}</strong></div></> : null}<div className="qtb__payable"><span>{advanceUsed > 0 ? 'To pay now' : 'Total'}</span><strong>{inr(total)}</strong></div><small className="qtb__muted">Lines without a rate are not billed.</small></div>
        {admission === null ? <div className="qtb__pay">
          <div className="qtb__mode" role="radiogroup" aria-label="Payment">
            <label><input type="radio" checked={!split} onChange={() => { setSplit(false); setPays((r) => [{ ...r[0], amount: '' }]); }} /> One payment</label>
            <label><input type="radio" checked={split} onChange={() => { setSplit(true); setPays([{ key: 1, method: 'cash', amount: '' }, { key: 2, method: 'upi', amount: '' }]); }} /> Split (cash + UPI…)</label>
          </div>
          {pays.map((p, index) => <div className="qtb__payrow" key={p.key}>
            <select value={p.method} aria-label={`Payment type ${index + 1}`} onChange={(e) => setPay(p.key, { method: e.target.value as PayRow['method'] })}>{METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select>
            <input type="number" min="0" step="0.01" aria-label={`Amount ${index + 1}`} value={p.amount} placeholder={split ? '0.00' : total.toFixed(2)} onChange={(e) => setPay(p.key, { amount: e.target.value })} />
            {split && pays.length > 1 ? <button type="button" className="qtb__x" aria-label={`Remove payment ${index + 1}`} onClick={() => setPays((rows) => rows.filter((r) => r.key !== p.key))}>×</button> : <span />}
          </div>)}
          {total > 0 ? <div className={`qtb__status ${over ? 'is-over' : due > 0 ? 'is-due' : 'is-paid'}`} role="status">
            <span>Received <strong>{inr(received)}</strong></span>
            <span>{over ? <>Too much <strong>{inr(received - total)}</strong></> : due > 0 ? <>Balance <strong>{inr(due)}</strong></> : <strong>Fully paid ✓</strong>}</span>
          </div> : null}
        </div> : null}
      </div>
    </div>
  </Modal>;
}
