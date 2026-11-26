import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { getErrorMessage } from '../../lib/api';
import { hasPermission } from '../../lib/permissions';
import { useAuth } from '../auth/AuthContext';
import { PHARMACY_BILLING } from '../../lib/features';
import { inpatientApi, type BillLine, type Admission, type Bill, type BillHeadOption, type MedicineRate, type PriceListItem } from './inpatient-billing.api';
import { PrintDocument } from '../../components/print/PrintDocument';
import { useLetterhead } from '../../lib/hospital';
import { InpatientBillSheet } from './InpatientBillSheet';
import { RoomRatesCard } from './RoomRatesCard';
import { GST_OPTIONS } from '../../lib/gst';
import './InpatientBilling.css';

/** One-tap descriptions for common charges, each with its bill heading; the price is typed unless picked from the price list. */
const QUICK_CHARGES: Array<[string, string]> = [
  ['admission', 'Admission fee'], ['consultation', 'Doctor visit'], ['consultation', 'Specialist consultation'], ['nursing', 'Nursing charges'],
  ['equipment', 'ICU monitoring charges'], ['equipment', 'Ventilator charges'], ['theatre_gases', 'Oxygen charges'], ['casualty', 'Casualty procedure'],
  ['procedures', 'Bedside procedure'], ['consumables', 'Consumables'], ['transfusion', 'Blood transfusion'], ['theatre', 'Theatre charges'],
  ['surgeon', 'Surgeon fee'], ['anaesthetist', 'Anaesthetist fee'],
];
/** Headings that are a doctor's fee: a doctor can be named and the line is kept as a professional fee. */
const DOCTOR_HEADS = new Set(['consultation', 'surgeon', 'anaesthetist']);
const FALLBACK_HEADS: BillHeadOption[] = [{ key: 'services', label: 'Other services' }];
const PAY_METHODS: Array<[string, string]> = [['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['bank_transfer', 'Bank transfer'], ['cheque', 'Cheque']];
const norm = (t: string) => t.toLowerCase().replace(/[^a-z]/g, '');
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const blankCharge = { head: 'services', description: '', quantity: '1', unitPrice: '', doctorId: '', chargeMasterId: null as number | null, gst: '0' };
type Panel = 'charge' | 'medicine' | 'advance' | 'final' | 'rates' | null;

/**
 * Inpatient billing, one patient at a time: pick the patient on the left, see what they owe on the right, and use
 * the four buttons (add charge, record advance, add room rent, final bill). Room rates are a setting, behind a button.
 */
export function InpatientBillingPage() {
  const { user } = useAuth();
  const manage = hasPermission(user, 'inpatient_billing.manage');
  const canFinalize = hasPermission(user, 'inpatient_billing.finalize');
  const letterhead = useLetterhead();
  const [searchParams] = useSearchParams();

  const [admissions, setAdmissions] = useState<Admission[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [showDischarged, setShowDischarged] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [bill, setBill] = useState<Bill | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [heads, setHeads] = useState<BillHeadOption[]>(FALLBACK_HEADS);
  const [doctors, setDoctors] = useState<Array<{ id: number; name: string }>>([]);
  const [charge, setCharge] = useState(blankCharge);
  // Editing a line: the corrected line is added and the old one removed with the reason "Corrected" (kept for audit).
  const [editing, setEditing] = useState<BillLine | null>(null);
  // Removed lines stay on record but are hidden unless asked for.
  const [showRemoved, setShowRemoved] = useState(false);
  const [priceSearch, setPriceSearch] = useState('');
  const [priceItems, setPriceItems] = useState<PriceListItem[]>([]);
  const [advance, setAdvance] = useState({ amount: '', method: 'cash', reference: '' });
  const [final, setFinal] = useState({ discount: '0', tax: '0' });
  // Medicine given to the patient: rate from the last stock import, can be typed over. Stock is kept in the pharmacy software.
  const [medSearch, setMedSearch] = useState('');
  const [medResults, setMedResults] = useState<MedicineRate[]>([]);
  const [med, setMed] = useState<{ item: MedicineRate; quantity: string; rate: string } | null>(null);

  const loadAdmissions = () => inpatientApi.admissions().then(setAdmissions).catch((e) => setError(getErrorMessage(e, 'Unable to load admissions'))).finally(() => setLoading(false));
  useEffect(() => {
    void loadAdmissions();
    void inpatientApi.doctors().then(setDoctors).catch(() => undefined);
    void inpatientApi.billHeads().then(setHeads).catch(() => undefined);
    // Opened from an admission's "Due" button: show that admission's bill straight away.
    const id = searchParams.get('admissionId');
    if (id && /^\d+$/.test(id)) void pick(Number(id));
  }, []);
  useEffect(() => {
    const term = priceSearch.trim();
    if (term.length < 2) { setPriceItems([]); return; }
    const timer = window.setTimeout(() => { void inpatientApi.priceList(term).then(setPriceItems).catch(() => setPriceItems([])); }, 250);
    return () => window.clearTimeout(timer);
  }, [priceSearch]);

  // By default: patients in hospital and discharged ones whose final bill is not made yet.
  const list = useMemo(() => {
    const term = search.trim().toLowerCase();
    return admissions
      .filter((a) => showDischarged || a.status !== 'discharged' || (a.billingStatus !== 'finalized'))
      .filter((a) => !term || `${a.patientName} ${a.admissionNumber} ${a.mrdNumber} ${a.wardName} ${a.bedNumber}`.toLowerCase().includes(term));
  }, [admissions, search, showDischarged]);

  const pick = async (id: number) => {
    setSelected(id); setError(''); setNotice(''); setPanel(null);
    try { setBill(await inpatientApi.bill(id)); } catch (e) { setError(getErrorMessage(e, 'Unable to load bill')); }
  };
  const act = async (fn: () => Promise<unknown>, message: string) => {
    if (!selected) return false;
    setBusy(true); setError('');
    try { await fn(); setBill(await inpatientApi.bill(selected)); setNotice(message); void loadAdmissions(); return true; }
    catch (e) { setError(getErrorMessage(e, 'Unable to update bill')); return false; }
    finally { setBusy(false); }
  };

  const headLabel = (key?: string) => heads.find((h) => h.key === key)?.label ?? key ?? '';
  const headOf = (category: string) => heads.find((h) => norm(h.key) === norm(category) || norm(h.label) === norm(category))?.key;
  useEffect(() => {
    const term = medSearch.trim();
    if (term.length < 2) { setMedResults([]); return; }
    const timer = window.setTimeout(() => { void inpatientApi.medicines(term).then(setMedResults).catch(() => setMedResults([])); }, 250);
    return () => window.clearTimeout(timer);
  }, [medSearch]);
  const medTotal = med ? (Number(med.quantity) || 0) * (Number(med.rate) || 0) : 0;
  const saveMedicine = async (e: FormEvent) => {
    e.preventDefault();
    if (!selected || !med) return;
    const label = [med.item.name, med.item.strength].filter(Boolean).join(' ');
    if (await act(() => inpatientApi.addCharge(selected, { category: 'pharmacy', medicationId: med.item.id, quantity: Number(med.quantity), unitPrice: Number(med.rate) }), `Added: ${label} × ${med.quantity} · ${money.format(medTotal)}`)) { setMed(null); setMedSearch(''); setPanel(null); }
  };
  const pickPrice = (item: PriceListItem) => { setCharge({ ...charge, chargeMasterId: item.source === 'service' ? null : item.id, description: item.name, unitPrice: String(item.unitPrice), head: headOf(item.category) ?? charge.head }); setPriceSearch(''); setPriceItems([]); };
  const chargeTotal = (Number(charge.quantity) || 0) * (Number(charge.unitPrice) || 0);

  const saveCharge = async (e: FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    if (chargeTotal >= 10000 && !window.confirm(`Add ${charge.description} × ${charge.quantity} = ${money.format(chargeTotal)} to the bill?`)) return;
    const doctorId = DOCTOR_HEADS.has(charge.head) && charge.doctorId ? Number(charge.doctorId) : null;
    const payload = { category: doctorId ? 'professional' : charge.head === 'consumables' ? 'other' : 'service', billHead: charge.head, ...(charge.chargeMasterId ? { chargeMasterId: charge.chargeMasterId } : { description: charge.description, unitPrice: Number(charge.unitPrice), gstRate: Number(charge.gst) || null }), quantity: Number(charge.quantity), doctorId };
    const old = editing;
    // Edit changes the line itself (the change is kept in the audit log); no extra cancelled copy on the bill.
    const run = old
      ? () => inpatientApi.updateCharge(selected, old.id, { billHead: charge.head, description: charge.description, quantity: Number(charge.quantity), unitPrice: Number(charge.unitPrice), gstRate: Number(charge.gst) || null, doctorId })
      : () => inpatientApi.addCharge(selected, payload);
    if (await act(run, old ? `Corrected: ${charge.description} · ${money.format(chargeTotal)}` : `Added: ${charge.description} · ${money.format(chargeTotal)}`)) { setCharge(blankCharge); setEditing(null); setPanel(null); }
  };
  const saveAdvance = async (e: FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    if (await act(() => inpatientApi.advance(selected, { amount: Number(advance.amount), method: advance.method, reference: advance.reference || null }), `Advance of ${money.format(Number(advance.amount))} recorded.`)) { setAdvance({ amount: '', method: 'cash', reference: '' }); setPanel(null); }
  };
  const saveFinal = async (e: FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    if (await act(() => inpatientApi.finalize(selected, { discount: Number(final.discount) || 0, tax: Number(final.tax) || 0, applyAdvances: true }), 'Final bill made. Advances were applied; collect any balance in Billing.')) setPanel(null);
  };

  const open = bill?.account.status === 'open';
  const discharged = bill?.admission.status === 'discharged';
  const due = bill ? (bill.invoice ? bill.invoice.balanceAmount : bill.totals.balanceDue) : 0;
  const activeLines = bill ? bill.lines.filter((l) => l.status === 'active') : [];

  return <div className="ipb2">
    <header className="ipb2__head">
      <p>Pick a patient to see their bill, add charges, take an advance or make the final bill.</p>
      <div className="ipb2__head-actions">
        <Button variant="secondary" onClick={() => setPanel('rates')}>Room rates</Button>
        {bill ? <Button onClick={() => window.setTimeout(() => window.print(), 100)}>{bill.account.status === 'finalized' ? 'Print final bill' : 'Print bill'}</Button> : null}
      </div>
    </header>
    {error ? <Alert tone="error">{error}</Alert> : null}
    {notice ? <Alert tone="success">{notice}</Alert> : null}

    <div className="ipb2__layout">
      {/* Left: who is in the hospital */}
      <aside className="ipb2__patients">
        <input className="ipb2__search" type="search" placeholder="Search name, IP no, UHID, ward" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search patients" />
        <label className="ipb2__toggle"><input type="checkbox" checked={showDischarged} onChange={(e) => setShowDischarged(e.target.checked)} /> Show discharged (final bill made)</label>
        {loading ? <p className="ipb2__muted">Loading…</p> : list.length === 0 ? <p className="ipb2__muted">{admissions.length ? 'No patient matches.' : 'No admitted patients.'}</p> : <ul>
          {list.map((a) => <li key={a.id}>
            <button type="button" className={`ipb2__patient${selected === a.id ? ' is-selected' : ''}`} onClick={() => void pick(a.id)}>
              <span className="ipb2__patient-name">{a.patientName}</span>
              <span className="ipb2__patient-meta">{a.admissionNumber} · {a.wardName}{a.bedNumber ? ` / ${a.bedNumber}` : ''}</span>
              <span className={`ipb2__pill ipb2__pill--${a.billingStatus === 'finalized' ? 'final' : a.status === 'discharged' ? 'pending' : 'running'}`}>{a.billingStatus === 'finalized' ? 'Final bill made' : a.status === 'discharged' ? 'Discharged · bill pending' : 'In hospital'}</span>
            </button>
          </li>)}
        </ul>}
      </aside>

      {/* Right: the selected patient's bill */}
      <main className="ipb2__bill">
        {!bill ? <div className="ipb2__empty"><strong>Choose a patient</strong><span>Their running bill shows here.</span></div> : <>
          <section className="ipb2__who">
            <div><h2>{bill.admission.patientName}</h2><p>{bill.admission.admissionNumber} · UHID {bill.admission.mrdNumber} · {bill.admission.wardName}{bill.admission.bedNumber ? ` / bed ${bill.admission.bedNumber}` : ''}{bill.admission.doctorName ? ` · ${bill.admission.doctorName}` : ''}</p></div>
            <span className={`ipb2__pill ipb2__pill--${open ? 'running' : 'final'}`}>{open ? 'Running bill' : 'Final bill'}</span>
          </section>

          <section className="ipb2__totals">
            <div><span>Charges</span><strong>{money.format(bill.totals.net)}</strong></div>
            <div><span>Advance paid</span><strong>{money.format(bill.totals.advances)}</strong></div>
            <div className={due > 0 ? 'is-due' : 'is-clear'}><span>{due > 0 ? 'Balance due' : 'Balance'}</span><strong>{due > 0 ? money.format(due) : 'Nothing due'}</strong></div>
          </section>

          {open ? <section className="ipb2__actions">
            {manage ? <Button onClick={() => { setCharge(blankCharge); setEditing(null); setPanel('charge'); }}>+ Add charge</Button> : null}
            {/* Pharmacy billing off: inpatient medicines are billed in the hospital's pharmacy software. */}
            {manage && PHARMACY_BILLING ? <Button onClick={() => { setMed(null); setMedSearch(''); setPanel('medicine'); }}>+ Add medicine</Button> : null}
            {manage ? <Button variant="secondary" onClick={() => setPanel('advance')}>Record advance</Button> : null}
            {manage ? <Button variant="secondary" loading={busy} onClick={() => void act(() => inpatientApi.roomCharges(selected!), 'Room rent added for every day of the stay.')}>Add room rent</Button> : null}
            {canFinalize ? <Button variant="secondary" onClick={() => setPanel('final')} title={discharged ? '' : 'Discharge the patient first'}>Final bill</Button> : null}
          </section> : bill.invoice ? <Alert tone="success">Final bill <strong>{bill.invoice.invoiceNumber}</strong>: {money.format(bill.invoice.total)}{bill.invoice.balanceAmount > 0 ? <> · balance <strong>{money.format(bill.invoice.balanceAmount)}</strong> to collect in Billing</> : ' · fully paid'}.</Alert> : null}

          <section className="ipb2__lines">
            <div className="ipb2__lines-head"><h3>Charges</h3><span>{activeLines.length} item{activeLines.length === 1 ? '' : 's'}{bill.lines.length > activeLines.length ? <label className="ipb2__show-removed"><input type="checkbox" checked={showRemoved} onChange={(e) => setShowRemoved(e.target.checked)} /> Show removed ({bill.lines.length - activeLines.length})</label> : null}</span></div>
            {bill.lines.length === 0 ? <p className="ipb2__muted">No charges yet. Use <strong>+ Add charge</strong> or <strong>Add room rent</strong>.</p> : <table>
              <thead><tr><th>Date</th><th>Item</th><th className="num">Qty</th><th className="num">Amount</th><th /></tr></thead>
              <tbody>{bill.lines.filter((l) => showRemoved || l.status === 'active').map((l) => <tr key={l.id} className={l.status === 'cancelled' ? 'is-cancelled' : ''}>
                <td className="nowrap">{new Date(`${l.chargeDate}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}</td>
                <td>{l.description}<small>{headLabel(l.head) || l.category}{l.status === 'cancelled' ? ' · cancelled' : ''}</small></td>
                <td className="num">{l.quantity}</td>
                <td className="num">{money.format(l.amount)}</td>
                <td className="num">{manage && open && l.status === 'active' && (l.category !== 'pharmacy' || !l.allocationId) ? <span className="ipb2__line-actions">{l.category !== 'room' && l.category !== 'pharmacy' ? <button type="button" className="ipb2__line-btn is-edit" onClick={() => { setEditing(l); setCharge({ ...blankCharge, head: (l.head ?? l.billHead ?? 'services') as typeof blankCharge.head, description: l.description, quantity: String(l.quantity), unitPrice: String(l.unitPrice), doctorId: l.doctorId ? String(l.doctorId) : '', chargeMasterId: null, gst: String(Number(l.gstRate ?? 0)) }); setPanel('charge'); }}>Edit</button> : null}<button type="button" className="ipb2__line-btn is-remove" onClick={() => { const reason = window.prompt(`Remove "${l.description}" from the bill? Give a reason:`)?.trim(); if (reason) void act(() => inpatientApi.cancelCharge(selected!, l.id, reason), 'Charge removed.'); }}>Remove</button></span> : null}</td>
              </tr>)}</tbody>
            </table>}
          </section>

          {bill.byHead && bill.byHead.some((h) => h.amount > 0) ? <details className="ipb2__summary">
            <summary>Summary by heading</summary>
            <table><tbody>{bill.byHead.filter((h) => h.amount > 0).map((h) => <tr key={h.head}><td>{h.label}</td><td className="num">{money.format(h.amount)}</td></tr>)}</tbody></table>
          </details> : null}
        </>}
      </main>
    </div>

    {/* Pop-ups, one task each */}
    {panel === 'rates' ? <Modal open title="Room rates (per day)" onClose={() => setPanel(null)} footer={<Button variant="secondary" onClick={() => setPanel(null)}>Close</Button>}><RoomRatesCard canManage={manage} /></Modal> : null}

    {panel === 'charge' && bill ? <Modal open title={`${editing ? 'Edit charge' : 'Add charge'} · ${bill.admission.patientName}`} onClose={() => { setPanel(null); setEditing(null); }}>
      <form className="ipb2__form" onSubmit={(e) => void saveCharge(e)}>
        <label className="ipb2__wide">Search price list<input autoFocus value={priceSearch} placeholder="e.g. nursing, oxygen, X-ray" onChange={(e) => setPriceSearch(e.target.value)} /></label>
        {priceItems.length ? <ul className="ipb2__price-list ipb2__wide">{priceItems.map((item) => <li key={`${item.source ?? "charge"}-${item.id}`}><button type="button" onClick={() => pickPrice(item)}><span>{item.name}<small>{headLabel(headOf(item.category)) || item.category}</small></span><strong>{money.format(item.unitPrice)}</strong></button></li>)}</ul> : null}
        {!charge.chargeMasterId ? <div className="ipb2__chips ipb2__wide"><span>Or pick:</span>{QUICK_CHARGES.map(([head, description]) => <button type="button" key={description} className={charge.description === description ? 'is-on' : ''} onClick={() => setCharge({ ...charge, head, description, chargeMasterId: null })}>{description}</button>)}</div>
          : <p className="ipb2__picked ipb2__wide">From price list: <strong>{charge.description}</strong> · {money.format(Number(charge.unitPrice))} <button type="button" className="ipb2__link" onClick={() => setCharge({ ...charge, chargeMasterId: null })}>change</button></p>}
        <label className="ipb2__wide">What is it?<input required disabled={!!charge.chargeMasterId} value={charge.description} onChange={(e) => setCharge({ ...charge, description: e.target.value })} placeholder="Description on the bill" /></label>
        <label>Quantity<input type="number" min="0.01" step="0.01" required value={charge.quantity} onChange={(e) => setCharge({ ...charge, quantity: e.target.value })} /></label>
        <label>Rate (₹)<input type="number" min="0" step="0.01" required disabled={!!charge.chargeMasterId} value={charge.unitPrice} onChange={(e) => setCharge({ ...charge, unitPrice: e.target.value })} /></label>
        <details className="ipb2__more ipb2__wide"><summary>More options (heading, GST, doctor)</summary><div className="ipb2__form">
          <label>Bill heading<select value={charge.head} onChange={(e) => setCharge({ ...charge, head: e.target.value })}>{heads.map((h) => <option key={h.key} value={h.key}>{h.label}</option>)}</select></label>
          {!charge.chargeMasterId ? <label>GST %<select value={charge.gst} onChange={(e) => setCharge({ ...charge, gst: e.target.value })}>{GST_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label> : null}
          {DOCTOR_HEADS.has(charge.head) ? <label>Doctor<select value={charge.doctorId} onChange={(e) => setCharge({ ...charge, doctorId: e.target.value })}><option value="">Select doctor</option>{doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label> : null}
        </div></details>
        <div className="ipb2__form-foot ipb2__wide"><span>Total <strong>{money.format(chargeTotal)}</strong></span><Button type="button" variant="secondary" onClick={() => setPanel(null)}>Cancel</Button><Button type="submit" loading={busy} disabled={!charge.description.trim() || chargeTotal <= 0}>{editing ? 'Save changes' : 'Add to bill'}</Button></div>
      </form>
    </Modal> : null}

    {panel === 'medicine' && bill ? <Modal open title={`Add medicine · ${bill.admission.patientName}`} onClose={() => setPanel(null)}>
      <form className="ipb2__form" onSubmit={(e) => void saveMedicine(e)}>
        {!med ? <>
          <label className="ipb2__wide">Medicine<input autoFocus value={medSearch} placeholder="Type 2+ letters, e.g. amoxi, paracetamol" onChange={(e) => setMedSearch(e.target.value)} /></label>
          {medResults.length ? <ul className="ipb2__price-list ipb2__wide">{medResults.map((item) => <li key={item.id}><button type="button" onClick={() => setMed({ item, quantity: '1', rate: item.rate != null ? String(item.rate) : '' })}><span>{item.name}{item.strength && !item.name.includes(item.strength) ? ` ${item.strength}` : ''}<small>{[item.genericName, item.form].filter(Boolean).join(' · ')}</small></span><strong>{item.rate != null ? money.format(item.rate) : 'No rate'}</strong></button></li>)}</ul>
            : medSearch.trim().length >= 2 ? <p className="ipb2__muted ipb2__wide">No medicine found. Check the spelling, or load the latest stock sheet in Pharmacy.</p> : null}
        </> : <>
          <p className="ipb2__picked ipb2__wide"><strong>{med.item.name}{med.item.strength && !med.item.name.includes(med.item.strength) ? ` ${med.item.strength}` : ''}</strong>{med.item.genericName ? ` · ${med.item.genericName}` : ''} <button type="button" className="ipb2__link" onClick={() => setMed(null)}>change</button></p>
          <label>Quantity<input autoFocus type="number" min="0.01" step="0.01" required value={med.quantity} onChange={(e) => setMed({ ...med, quantity: e.target.value })} /></label>
          <label>Rate (₹){med.item.rate != null ? <small className="ipb2__hint">From last stock sheet: {money.format(med.item.rate)} · type to change</small> : <small className="ipb2__hint">No rate on file · type it</small>}<input type="number" min="0.01" step="0.01" required value={med.rate} onChange={(e) => setMed({ ...med, rate: e.target.value })} /></label>
        </>}
        <div className="ipb2__form-foot ipb2__wide"><span>{med ? <>Total <strong>{money.format(medTotal)}</strong></> : 'Billed under Pharmacy charges'}</span><Button type="button" variant="secondary" onClick={() => setPanel(null)}>Cancel</Button><Button type="submit" loading={busy} disabled={!med || medTotal <= 0}>Add to bill</Button></div>
      </form>
    </Modal> : null}

    {panel === 'advance' && bill ? <Modal open size="sm" title={`Record advance · ${bill.admission.patientName}`} onClose={() => setPanel(null)}>
      <form className="ipb2__form" onSubmit={(e) => void saveAdvance(e)}>
        <label className="ipb2__wide">Amount (₹)<input autoFocus type="number" min="0.01" step="0.01" required value={advance.amount} onChange={(e) => setAdvance({ ...advance, amount: e.target.value })} /></label>
        <label>Paid by<select value={advance.method} onChange={(e) => setAdvance({ ...advance, method: e.target.value })}>{PAY_METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label>Reference<input value={advance.reference} onChange={(e) => setAdvance({ ...advance, reference: e.target.value })} placeholder={advance.method === 'cash' ? 'Optional' : 'UPI / card / cheque no.'} /></label>
        <div className="ipb2__form-foot ipb2__wide"><Button type="button" variant="secondary" onClick={() => setPanel(null)}>Cancel</Button><Button type="submit" loading={busy}>Record advance</Button></div>
      </form>
    </Modal> : null}

    {panel === 'final' && bill ? <Modal open size="sm" title={`Final bill · ${bill.admission.patientName}`} onClose={() => setPanel(null)}>
      {!discharged ? <Alert tone="warning">Discharge the patient first (Inpatient &amp; Beds → Discharge). The final bill is made after discharge.</Alert> : <form className="ipb2__form" onSubmit={(e) => void saveFinal(e)}>
        <p className="ipb2__wide ipb2__muted">Charges {money.format(bill.totals.gross)} · advance paid {money.format(bill.totals.advances)}. Advances are applied automatically.</p>
        <label>Discount (₹)<input type="number" min="0" step="0.01" value={final.discount} onChange={(e) => setFinal({ ...final, discount: e.target.value })} /></label>
        <label>Extra tax (₹)<input type="number" min="0" step="0.01" value={final.tax} onChange={(e) => setFinal({ ...final, tax: e.target.value })} /></label>
        <p className="ipb2__wide">Balance after discount: <strong>{money.format(Math.max(0, bill.totals.gross - (Number(final.discount) || 0) + (Number(final.tax) || 0) - bill.totals.advances))}</strong></p>
        <div className="ipb2__form-foot ipb2__wide"><Button type="button" variant="secondary" onClick={() => setPanel(null)}>Cancel</Button><Button type="submit" loading={busy}>Make final bill</Button></div>
      </form>}
    </Modal> : null}

    {bill ? <PrintDocument><InpatientBillSheet bill={bill} letterhead={letterhead} /></PrintDocument> : null}
  </div>;
}

export default InpatientBillingPage;
