import { useEffect, useMemo, useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { PatientSearchField } from '../../components/ui/PatientSearchField';
import { api, getErrorMessage } from '../../lib/api';
import type { Patient } from '../../types';
import { laboratoryApi } from '../laboratory/laboratory.api';
import { doctorsApi, type ConsultantOption } from '../doctors/doctors.api';
import { billingApi, type BillingInvoice } from './billing.api';
import { PatientBillPanel } from './PatientBillPanel';
import './QuickTestBill.css';

type Kind = 'lab' | 'radiology';
interface Item { id: number; name: string; code: string; category: string | null; price: number; gstRate: number | null }
type PayRow = { key: number; method: 'cash' | 'card' | 'upi' | 'bank_transfer'; amount: string };

const METHODS: Array<{ value: PayRow['method']; label: string }> = [
  { value: 'cash', label: 'Cash' }, { value: 'upi', label: 'UPI' }, { value: 'card', label: 'Card' }, { value: 'bank_transfer', label: 'Bank transfer' },
];
const inr = (v: number) => `₹ ${v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const round2 = (v: number) => Math.round(v * 100) / 100;

async function loadItems(kind: Kind): Promise<Item[]> {
  if (kind === 'lab') {
    return (await laboratoryApi.listTests()).map((t) => ({ id: t.id, name: t.name, code: t.code, category: t.category ?? null, price: Number(t.price ?? 0), gstRate: t.gstRate ? Number(t.gstRate) : null }));
  }
  const rows = (await api.get<{ data: Array<{ id: number; modalityCode: string; modalityName: string; category: string | null; price: string | number; gstRate?: string | number | null; isActive: boolean }> }>('/radiology/modalities')).data.data;
  return rows.filter((m) => m.isActive !== false).map((m) => ({ id: m.id, name: m.modalityName, code: m.modalityCode, category: m.category, price: Number(m.price ?? 0), gstRate: Number(m.gstRate) ? Number(m.gstRate) : null }));
}

/**
 * Bill only: a patient who comes just for a test or a scan pays and goes. Pick the patient, tick the tests, take the
 * payment (one way or split, e.g. cash + UPI) and the bill prints. It does not create a lab / imaging order.
 */
export function QuickTestBill({ kind, onClose }: { kind: Kind; onClose: () => void }) {
  const label = kind === 'lab' ? 'Lab bill' : 'Imaging bill';
  const [items, setItems] = useState<Item[] | null>(null);
  const [patient, setPatient] = useState<Patient | null>(null);
  const [search, setSearch] = useState('');
  const [listOpen, setListOpen] = useState(false);
  // Doctor who asked for the tests: printed on each line ("CBC | Dr. …"). Optional.
  const [doctors, setDoctors] = useState<ConsultantOption[]>([]);
  const [doctorId, setDoctorId] = useState('');
  useEffect(() => { doctorsApi.consultants().then(setDoctors).catch(() => setDoctors([])); }, []);
  const [chosen, setChosen] = useState<Array<Item & { rate: string }>>([]);
  const [discount, setDiscount] = useState('');
  const [split, setSplit] = useState(false);
  const [pays, setPays] = useState<PayRow[]>([{ key: 1, method: 'cash', amount: '' }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<BillingInvoice | null>(null);

  useEffect(() => { loadItems(kind).then(setItems).catch((err) => setError(getErrorMessage(err, `Unable to load the ${kind === 'lab' ? 'test' : 'imaging'} list`))); }, [kind]);

  const term = search.trim().toLowerCase();
  const matches = useMemo(() => (items ?? []).filter((i) => !chosen.some((c) => c.id === i.id) && (!term || i.name.toLowerCase().includes(term) || i.code.toLowerCase().includes(term) || (i.category ?? '').toLowerCase().includes(term))).slice(0, 250), [items, chosen, term]);
  const subtotal = round2(chosen.reduce((s, c) => s + (Number(c.rate) || 0), 0));
  const discountValue = Math.min(subtotal, Math.max(0, Number(discount) || 0));
  const total = round2(subtotal - discountValue);
  // One payment: the amount defaults to the full bill. Split: whatever is typed in each row.
  const received = round2(split ? pays.reduce((s, p) => s + Math.max(0, Number(p.amount) || 0), 0) : (pays[0].amount === '' ? total : Math.max(0, Number(pays[0].amount) || 0)));
  const over = received > total + 0.009;
  const due = round2(Math.max(0, total - received));

  const add = (i: Item) => { setChosen((c) => [...c, { ...i, rate: String(i.price) }]); setSearch(''); setListOpen(false); };
  const setPay = (key: number, patch: Partial<PayRow>) => setPays((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const save = async () => {
    setError('');
    if (!patient) { setError('Choose the patient'); return; }
    if (!chosen.length) { setError(`Add at least one ${kind === 'lab' ? 'test' : 'scan / X-ray'}`); return; }
    if (chosen.some((c) => c.rate.trim() === '' || !(Number(c.rate) >= 0))) { setError('Every line needs a price'); return; }
    if (over) { setError(`Payment ${inr(received)} is more than the bill ${inr(total)}`); return; }
    setBusy(true);
    try {
      // Lines at their full price; the discount is one line on the bill.
      const invoice = await billingApi.createInvoice({
        patientId: patient.id,
        dueDate: null,
        discount: discountValue,
        notes: kind === 'lab' ? 'Laboratory bill' : 'Radiology bill',
        items: chosen.map((c) => ({ chargeId: null, description: c.name, quantity: 1, unitPrice: round2(Number(c.rate) || 0), gstRate: c.gstRate, section: kind === 'lab' ? 'Laboratory Services' : 'Radiology', doctorId: doctorId ? Number(doctorId) : null })),
      });
      const payments = split
        ? pays.map((p) => ({ method: p.method, amount: round2(Math.max(0, Number(p.amount) || 0)) })).filter((p) => p.amount > 0)
        : received > 0 ? [{ method: pays[0].method, amount: received }] : [];
      for (const p of payments) await billingApi.recordPayment({ invoiceId: invoice.id, amount: p.amount, method: p.method, reference: `Quick bill ${invoice.invoiceNumber}` });
      const fresh = (await billingApi.listInvoices(patient.id).catch(() => [])).find((row) => row.id === invoice.id);
      setSaved(fresh ?? invoice);
    } catch (err) { setError(getErrorMessage(err, 'Unable to save the bill')); setBusy(false); }
  };

  if (saved) return <PatientBillPanel invoice={saved} onClose={onClose} autoPrint />;

  return <Modal open title={label} onClose={onClose} footer={<>
    <Button variant="secondary" onClick={onClose}>Cancel</Button>
    <Button loading={busy} disabled={!patient || !chosen.length || over} onClick={() => void save()}>Save &amp; print bill</Button>
  </>}>
    <div className="qtb">
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div className="qtb__patient">
        {patient ? <div className="qtb__picked"><div><strong>{patient.fullName}</strong><small>UHID {patient.mrdNumber}{patient.ageYears != null ? ` · ${patient.ageYears} y` : ''}{patient.gender ? ` · ${patient.gender}` : ''}</small></div><button type="button" onClick={() => setPatient(null)}>Change</button></div>
          : <PatientSearchField label="Patient" onSelect={setPatient} />}
      </div>
      <label className="qtb__doctor"><span>Referred by doctor</span><select value={doctorId} onChange={(e) => setDoctorId(e.target.value)}><option value="">— (optional)</option>{doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>

      {/* Dropdown: opens on click / typing, closes after picking or clicking elsewhere. */}
      <div className="qtb__search" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setListOpen(false); }}>
        <input type="search" placeholder={kind === 'lab' ? 'Search or pick a test, e.g. CBC, sugar, thyroid' : 'Search or pick a scan, e.g. X-ray, USG, CT'} value={search}
          onChange={(e) => { setSearch(e.target.value); setListOpen(true); }} onFocus={() => setListOpen(true)} onClick={() => setListOpen(true)}
          onKeyDown={(e) => { if (e.key === 'Escape') setListOpen(false); if (e.key === 'Enter' && matches[0]) { e.preventDefault(); add(matches[0]); } }}
          aria-label="Search" aria-expanded={listOpen} role="combobox" aria-controls="qtb-options" />
        <span className="qtb__caret" aria-hidden="true">▾</span>
        {listOpen ? <div className="qtb__dropdown" id="qtb-options" role="listbox">
          {items === null && !error ? <p className="qtb__muted">Loading…</p> : null}
          {matches.length ? <div className="qtb__options">{matches.map((i) => <button type="button" role="option" aria-selected={false} key={i.id} onClick={() => add(i)}><span>{i.name}<small>{i.category || i.code}</small></span><strong>{inr(i.price)}</strong></button>)}</div>
            : items ? <p className="qtb__muted">{term ? `Nothing matches "${search}".` : 'Everything is already on the bill.'}</p> : null}
        </div> : null}
      </div>

      <div className="qtb__lines">
        {chosen.length ? <table>
          <thead><tr><th>{kind === 'lab' ? 'Test' : 'Scan / X-ray'}</th><th className="num">Price (₹)</th><th aria-label="Remove" /></tr></thead>
          <tbody>{chosen.map((c) => <tr key={c.id}>
            <td>{c.name}{c.gstRate ? <small> incl. {c.gstRate}% GST</small> : null}</td>
            <td className="num"><input type="number" min="0" step="0.01" value={c.rate} aria-label={`Price of ${c.name}`} onChange={(e) => setChosen((rows) => rows.map((r) => (r.id === c.id ? { ...r, rate: e.target.value } : r)))} /></td>
            <td><button type="button" className="qtb__x" aria-label={`Remove ${c.name}`} onClick={() => setChosen((rows) => rows.filter((r) => r.id !== c.id))}>×</button></td>
          </tr>)}</tbody>
        </table> : <p className="qtb__muted">Tap a {kind === 'lab' ? 'test' : 'scan'} above to add it to the bill.</p>}
      </div>

      <div className="qtb__money">
        <div className="qtb__totals">
          <div><span>Total</span><strong>{inr(subtotal)}</strong></div>
          <div><span>Discount (₹)</span><input type="number" min="0" step="0.01" value={discount} placeholder="0" onChange={(e) => setDiscount(e.target.value)} aria-label="Discount in rupees" /></div>
          <div className="qtb__payable"><span>To pay</span><strong>{inr(total)}</strong></div>
        </div>
        <div className="qtb__pay">
          <div className="qtb__mode" role="radiogroup" aria-label="Payment">
            <label><input type="radio" checked={!split} onChange={() => { setSplit(false); setPays((r) => [{ ...r[0], amount: '' }]); }} /> One payment</label>
            <label><input type="radio" checked={split} onChange={() => { setSplit(true); setPays([{ key: 1, method: 'cash', amount: '' }, { key: 2, method: 'upi', amount: '' }]); }} /> Split (cash + UPI…)</label>
          </div>
          {pays.map((p, index) => <div className="qtb__payrow" key={p.key}>
            <select value={p.method} aria-label={`Payment type ${index + 1}`} onChange={(e) => setPay(p.key, { method: e.target.value as PayRow['method'] })}>{METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select>
            <input type="number" min="0" step="0.01" aria-label={`Amount ${index + 1}`} value={p.amount} placeholder={split ? '0.00' : total.toFixed(2)} onChange={(e) => setPay(p.key, { amount: e.target.value })} />
            {split && pays.length > 1 ? <button type="button" className="qtb__x" aria-label={`Remove payment ${index + 1}`} onClick={() => setPays((rows) => rows.filter((r) => r.key !== p.key))}>×</button> : <span />}
          </div>)}
          {split && pays.length < 4 ? <button type="button" className="qtb__addpay" onClick={() => setPays((rows) => [...rows, { key: Date.now(), method: METHODS.find((m) => !rows.some((r) => r.method === m.value))?.value ?? 'cash', amount: '' }])}>+ Add payment</button> : null}
          {total > 0 ? <div className={`qtb__status ${over ? 'is-over' : due > 0 ? 'is-due' : 'is-paid'}`} role="status">
            <span>Received <strong>{inr(received)}</strong></span>
            <span>{over ? <>Too much <strong>{inr(received - total)}</strong></> : due > 0 ? <>Balance <strong>{inr(due)}</strong></> : <strong>Fully paid ✓</strong>}</span>
          </div> : null}
        </div>
      </div>
    </div>
  </Modal>;
}
