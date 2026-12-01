import { useEffect, useState, type FormEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { getErrorMessage } from '../../lib/api';
import { hasAnyPermission, hasPermission } from '../../lib/permissions';
import { useAuth } from '../auth/AuthContext';
import { PHARMACY_BILLING } from '../../lib/features';
import { billApi, inpatientApi, packagesApi, type TreatmentPackage, type Bill, type BillHeadOption, type BillLine, type BillTarget, type MedicineRate, type PriceListItem } from './inpatient-billing.api';
import { PrintDocument } from '../../components/print/PrintDocument';
import { useLetterhead } from '../../lib/hospital';
import { InpatientBillSheet } from './InpatientBillSheet';
import { GST_OPTIONS } from '../../lib/gst';
import { billingApi, type BillingInvoice } from '../billing/billing.api';
import { PatientBillPanel } from '../billing/PatientBillPanel';
import './InpatientBilling.css';

/** One-tap descriptions for common charges, each with its bill heading; the price is typed unless picked from the price list. */
const QUICK_CHARGES: Array<[string, string]> = [
  ['admission', 'Admission fee'], ['consultation', 'Doctor visit'], ['consultation', 'Specialist consultation'], ['nursing', 'Nursing charges'],
  ['equipment', 'ICU monitoring charges'], ['equipment', 'Ventilator charges'], ['theatre_gases', 'Oxygen charges'], ['casualty', 'Casualty procedure'],
  ['procedures', 'Bedside procedure'], ['consumables', 'Consumables'], ['transfusion', 'Blood transfusion'], ['theatre', 'Theatre charges'],
  ['surgeon', 'Surgeon fee'], ['anaesthetist', 'Anaesthetist fee'],
];
const ER_QUICK_CHARGES: Array<[string, string]> = [
  ['consultation', 'Emergency consultation'], ['equipment', 'Oxygen (per hour)'], ['casualty', 'Casualty procedure'], ['casualty', 'Dressing'],
  ['casualty', 'Suturing'], ['nursing', 'Observation'], ['equipment', 'Nebulisation'], ['equipment', 'ECG'], ['consumables', 'Consumables'], ['procedures', 'Procedure'],
];
/** Headings that are a doctor's fee: a doctor can be named and the line is kept as a professional fee. */
const DOCTOR_HEADS = new Set(['consultation', 'surgeon', 'anaesthetist']);
const FALLBACK_HEADS: BillHeadOption[] = [{ key: 'services', label: 'Other services' }];
const PAY_METHODS: Array<[string, string]> = [['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['bank_transfer', 'Bank transfer'], ['cheque', 'Cheque']];
const norm = (t: string) => t.toLowerCase().replace(/[^a-z]/g, '');
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const round2 = (v: number) => Math.round(v * 100) / 100;
const blankCharge = { head: 'services', description: '', quantity: '1', unitPrice: '', doctorId: '', chargeMasterId: null as number | null, gst: '0' };
type Panel = 'charge' | 'medicine' | 'advance' | 'final' | null;
type PayRow = { key: number; method: string; amount: string };

/**
 * A patient's running bill: every line so far (Edit / Remove on each), add charge, record advance, room rent
 * (inpatients) and the final bill. Works for an admission and for an emergency (ER) visit: an ER bill moves onto the
 * inpatient bill when the patient is admitted; a patient going home from the ER gets the final bill and pays here.
 */
export function BillEditor({ target, onChanged, onOpen }: { target: BillTarget; onChanged?: () => void; onOpen?: (t: BillTarget) => void }) {
  const { user } = useAuth();
  const er = target.kind === 'er';
  const manage = er ? hasAnyPermission(user, ['inpatient_billing.manage', 'billing.create', 'emergency.update']) : hasPermission(user, 'inpatient_billing.manage');
  const canMoney = er ? hasAnyPermission(user, ['inpatient_billing.manage', 'inpatient_billing.finalize', 'billing.create']) : manage;
  const canFinalize = er ? hasAnyPermission(user, ['inpatient_billing.finalize', 'billing.create']) : hasPermission(user, 'inpatient_billing.finalize');
  const letterhead = useLetterhead();
  const calls = billApi(target);

  const [bill, setBill] = useState<Bill | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [heads, setHeads] = useState<BillHeadOption[]>(FALLBACK_HEADS);
  const [doctors, setDoctors] = useState<Array<{ id: number; name: string }>>([]);
  const [charge, setCharge] = useState(blankCharge);
  const [editing, setEditing] = useState<BillLine | null>(null);
  const [showRemoved, setShowRemoved] = useState(false);
  const [priceSearch, setPriceSearch] = useState('');
  const [priceItems, setPriceItems] = useState<PriceListItem[]>([]);
  const [advance, setAdvance] = useState({ amount: '', method: 'cash', reference: '' });
  const [final, setFinal] = useState({ discount: '0', tax: '0' });
  const [pays, setPays] = useState<PayRow[]>([{ key: 1, method: 'cash', amount: '' }]);
  const [printInvoice, setPrintInvoice] = useState<BillingInvoice | null>(null);
  const [medSearch, setMedSearch] = useState('');
  const [medResults, setMedResults] = useState<MedicineRate[]>([]);
  const [med, setMed] = useState<{ item: MedicineRate; quantity: string; rate: string } | null>(null);
  // Treatment packages for this bill (inpatient only).
  const [packages, setPackages] = useState<TreatmentPackage[]>([]);
  const [packageId, setPackageId] = useState('');

  const reload = async () => { try { setBill(await calls.bill()); } catch (e) { setError(getErrorMessage(e, 'Unable to load bill')); } };
  useEffect(() => {
    setBill(null); setError(''); setNotice(''); setPanel(null); setShowRemoved(false);
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.kind, target.id]);
  useEffect(() => {
    void inpatientApi.doctors().then(setDoctors).catch(() => undefined);
    void inpatientApi.billHeads().then(setHeads).catch(() => undefined);
    if (!er) void packagesApi.list().then(setPackages).catch(() => undefined);
  }, []);
  useEffect(() => {
    const term = priceSearch.trim();
    if (term.length < 2) { setPriceItems([]); return; }
    const timer = window.setTimeout(() => { void inpatientApi.priceList(term).then(setPriceItems).catch(() => setPriceItems([])); }, 250);
    return () => window.clearTimeout(timer);
  }, [priceSearch]);
  useEffect(() => {
    const term = medSearch.trim();
    if (term.length < 2) { setMedResults([]); return; }
    const timer = window.setTimeout(() => { void inpatientApi.medicines(term).then(setMedResults).catch(() => setMedResults([])); }, 250);
    return () => window.clearTimeout(timer);
  }, [medSearch]);

  const act = async (fn: () => Promise<unknown>, message: string) => {
    setBusy(true); setError('');
    try { await fn(); setBill(await calls.bill()); setNotice(message); onChanged?.(); return true; }
    catch (e) { setError(getErrorMessage(e, 'Unable to update bill')); return false; }
    finally { setBusy(false); }
  };

  // Room rent: say what actually happened (days added / already there / ward has no room rate) instead of a fixed message.
  const addRoomRent = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      const { accrual: r, bill: fresh } = await calls.roomCharges();
      setBill(fresh); onChanged?.();
      const missing = r.missingTariffDays ?? [];
      const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
      const noRate = missing.length ? `No room rate is set for this ward${r.created + r.unchanged + r.waived > 0 ? ` for ${days(missing.length)}` : ''}. Click "Room rates", add the daily rate for this ward, then press Add room rent again.` : '';
      if (!r.created && !r.unchanged && missing.length) setError(noRate);
      else {
        setNotice(r.created ? `Room rent added for ${days(r.created)}.` : `Room rent is already up to date (${days(r.unchanged)}).`);
        if (noRate) setError(noRate);
      }
    } catch (e) { setError(getErrorMessage(e, 'Unable to add room rent')); }
    finally { setBusy(false); }
  };

  const headLabel = (key?: string) => heads.find((h) => h.key === key)?.label ?? key ?? '';
  const headOf = (category: string) => heads.find((h) => norm(h.key) === norm(category) || norm(h.label) === norm(category))?.key;
  const medTotal = med ? (Number(med.quantity) || 0) * (Number(med.rate) || 0) : 0;
  const saveMedicine = async (e: FormEvent) => {
    e.preventDefault();
    if (!med) return;
    const label = [med.item.name, med.item.strength].filter(Boolean).join(' ');
    if (await act(() => calls.addCharge({ category: 'pharmacy', medicationId: med.item.id, quantity: Number(med.quantity), unitPrice: Number(med.rate) }), `Added: ${label} × ${med.quantity} · ${money.format(medTotal)}`)) { setMed(null); setMedSearch(''); setPanel(null); }
  };
  const pickPrice = (item: PriceListItem) => { setCharge({ ...charge, chargeMasterId: item.source === 'service' ? null : item.id, description: item.name, unitPrice: String(item.unitPrice), head: headOf(item.category) ?? charge.head }); setPriceSearch(''); setPriceItems([]); };
  const chargeTotal = (Number(charge.quantity) || 0) * (Number(charge.unitPrice) || 0);

  const saveCharge = async (e: FormEvent) => {
    e.preventDefault();
    if (chargeTotal >= 10000 && !window.confirm(`Add ${charge.description} × ${charge.quantity} = ${money.format(chargeTotal)} to the bill?`)) return;
    const doctorId = DOCTOR_HEADS.has(charge.head) && charge.doctorId ? Number(charge.doctorId) : null;
    const payload = { category: doctorId ? 'professional' : charge.head === 'consumables' ? 'other' : 'service', billHead: charge.head, ...(charge.chargeMasterId ? { chargeMasterId: charge.chargeMasterId } : { description: charge.description, unitPrice: Number(charge.unitPrice), gstRate: Number(charge.gst) || null }), quantity: Number(charge.quantity), doctorId };
    const old = editing;
    const run = old
      ? () => calls.updateCharge(old.id, { billHead: charge.head, description: charge.description, quantity: Number(charge.quantity), unitPrice: Number(charge.unitPrice), gstRate: Number(charge.gst) || null, doctorId })
      : () => calls.addCharge(payload);
    if (await act(run, old ? `Corrected: ${charge.description} · ${money.format(chargeTotal)}` : `Added: ${charge.description} · ${money.format(chargeTotal)}`)) { setCharge(blankCharge); setEditing(null); setPanel(null); }
  };
  const saveAdvance = async (e: FormEvent) => {
    e.preventDefault();
    if (await act(() => calls.advance({ amount: Number(advance.amount), method: advance.method, reference: advance.reference || null }), `Advance of ${money.format(Number(advance.amount))} recorded.`)) { setAdvance({ amount: '', method: 'cash', reference: '' }); setPanel(null); }
  };

  const openPrint = async (invoiceNumber: string) => {
    if (!bill?.admission.patientId) return;
    try {
      const found = (await billingApi.listInvoices(bill.admission.patientId)).find((i) => i.invoiceNumber === invoiceNumber);
      if (found) setPrintInvoice(found); else setError('Bill saved, but it could not be opened for printing. Print it from Billing.');
    } catch (e) { setError(getErrorMessage(e, 'Unable to open the bill for printing')); }
  };
  // One payment row left empty = the whole amount due now.
  const payAmount = (p: PayRow) => {
    if (pays.length === 1 && p.amount === '' && bill) return round2(Math.max(0, bill.totals.gross - (Number(final.discount) || 0) - bill.totals.advances));
    return Math.max(0, Number(p.amount) || 0);
  };
  const saveFinal = async (e: FormEvent) => {
    e.preventDefault();
    if (!er) {
      if (await act(() => calls.finalize({ discount: Number(final.discount) || 0, tax: Number(final.tax) || 0, applyAdvances: true }), 'Final bill made. Advances were applied; collect any balance in Billing.')) setPanel(null);
      return;
    }
    const payments = pays.map((p) => ({ method: p.method, amount: round2(payAmount(p)) })).filter((p) => p.amount > 0);
    setBusy(true); setError('');
    try {
      const fresh = await calls.finalize({ discount: Number(final.discount) || 0, payments });
      setBill(fresh); setPanel(null); onChanged?.();
      setNotice(`Emergency bill ${fresh.invoice?.invoiceNumber ?? ''} made.`);
      if (fresh.invoice) await openPrint(fresh.invoice.invoiceNumber);
    } catch (err) { setError(getErrorMessage(err, 'Unable to make the bill')); }
    finally { setBusy(false); }
  };

  if (printInvoice) return <PatientBillPanel invoice={printInvoice} autoPrint onClose={() => setPrintInvoice(null)} />;
  if (!bill) return error ? <Alert tone="error">{error}</Alert> : <p className="ipb2__muted">Loading bill…</p>;

  const open = bill.account.status === 'open';
  const moved = bill.account.status === 'moved';
  const left = bill.admission.status === 'discharged';
  const due = bill.invoice ? bill.invoice.balanceAmount : bill.totals.balanceDue;
  // Lines on the bill (charged, or included in the package); removed lines are hidden unless asked for.
  const activeLines = bill.lines.filter((l) => l.status !== 'cancelled');
  const erDiscount = Number(final.discount) || 0;
  const erToPay = round2(Math.max(0, bill.totals.gross - erDiscount - bill.totals.advances));
  const erPaying = round2(pays.reduce((s, p) => s + payAmount(p), 0));
  const pill = moved ? ['final', 'Moved to inpatient bill'] : !open ? ['final', 'Final bill'] : er ? (left ? ['pending', 'Left ER · bill pending'] : ['running', 'In ER · running bill']) : ['running', 'Running bill'];
  const quick = er ? ER_QUICK_CHARGES : QUICK_CHARGES;

  return <div className="ipb2__bill">
    {error ? <Alert tone="error">{error}</Alert> : null}
    {notice ? <Alert tone="success">{notice}</Alert> : null}
    <section className="ipb2__who">
      <div><h2>{bill.admission.patientName}</h2><p>{er ? `ER ${bill.admission.admissionNumber}` : bill.admission.admissionNumber} · UHID {bill.admission.mrdNumber} · {er ? 'Emergency' : `${bill.admission.wardName}${bill.admission.bedNumber ? ` / bed ${bill.admission.bedNumber}` : ''}`}{bill.admission.doctorName ? ` · ${bill.admission.doctorName}` : ''}</p></div>
      <div className="ipb2__who-side">
        <span className={`ipb2__pill ipb2__pill--${pill[0]}`}>{pill[1]}</span>
        {!moved && bill.lines.length ? <Button size="sm" variant="secondary" onClick={() => window.setTimeout(() => window.print(), 100)}>{er ? 'Print charges' : open ? 'Print bill' : 'Print final bill'}</Button> : null}
      </div>
    </section>

    {moved && bill.movedTo ? <Alert tone="info">The patient was admitted. These ER charges and advances are now on inpatient bill <strong>{bill.movedTo.admissionNumber}</strong>; make changes there.{onOpen ? <> <Button size="sm" variant="secondary" onClick={() => onOpen({ kind: 'ip', id: bill.movedTo!.admissionId })}>Open inpatient bill</Button></> : null}</Alert> : null}

    {!moved ? <section className="ipb2__totals">
      <div><span>Charges</span><strong>{money.format(bill.totals.net)}</strong></div>
      <div><span>Advance paid</span><strong>{money.format(bill.totals.advances)}</strong></div>
      <div className={due > 0 ? 'is-due' : 'is-clear'}><span>{due > 0 ? 'Balance due' : 'Balance'}</span><strong>{due > 0 ? money.format(due) : 'Nothing due'}</strong></div>
    </section> : null}

    {!moved && !er && bill.treatmentPackage ? <section className="ipb2__package">
      <div><strong>Package: {bill.treatmentPackage.name}</strong> · {money.format(bill.treatmentPackage.price)} · {bill.treatmentPackage.includedDays} day{bill.treatmentPackage.includedDays === 1 ? '' : 's'}
        <small>{bill.treatmentPackage.coveredLines} charge{bill.treatmentPackage.coveredLines === 1 ? '' : 's'} worth {money.format(bill.treatmentPackage.coveredAmount)} included. Charges outside the package (and extra days) are billed as usual.</small></div>
      {manage && open ? <Button size="sm" variant="ghost" loading={busy} onClick={() => { const reason = window.prompt('Remove the package from this bill? Every included charge will be billed again. Reason:')?.trim(); if (reason) void act(() => packagesApi.remove(target.id, reason), 'Package removed; all charges are billed item by item.'); }}>Remove package</Button> : null}
    </section> : null}
    {!moved && !er && !bill.treatmentPackage && manage && open && packages.length ? <section className="ipb2__package ipb2__package--choose">
      <label>Treatment package <select value={packageId} onChange={(e) => setPackageId(e.target.value)}><option value="">Itemised billing (no package)</option>{packages.map((p) => <option key={p.id} value={p.id}>{p.name} · {money.format(p.price)} · {p.includedDays} d</option>)}</select></label>
      <Button size="sm" variant="secondary" disabled={!packageId} loading={busy} onClick={() => void act(() => packagesApi.apply(target.id, Number(packageId)), 'Package applied: included charges are no longer added to the total.').then((ok) => { if (ok) setPackageId(''); })}>Apply package</Button>
      {packageId ? <small>{(() => { const p = packages.find((x) => String(x.id) === packageId); return p ? `Covers: ${p.coveredLabels.join(', ')}${p.exclusions ? ` · Not included: ${p.exclusions}` : ''}` : ''; })()}</small> : null}
    </section> : null}

    {open ? <section className="ipb2__actions">
      {manage ? <Button onClick={() => { setCharge(blankCharge); setEditing(null); setPanel('charge'); }}>+ Add charge</Button> : null}
      {manage && PHARMACY_BILLING ? <Button onClick={() => { setMed(null); setMedSearch(''); setPanel('medicine'); }}>+ Add medicine</Button> : null}
      {canMoney ? <Button variant="secondary" onClick={() => setPanel('advance')}>Record advance</Button> : null}
      {manage && !er ? <Button variant="secondary" loading={busy} onClick={() => void addRoomRent()}>Add room rent</Button> : null}
      {canFinalize ? <Button variant="secondary" onClick={() => { setFinal({ discount: '0', tax: '0' }); setPays([{ key: 1, method: 'cash', amount: '' }]); setPanel('final'); }} title={er || left ? '' : 'Discharge the patient first'}>{er ? 'Final bill & payment' : 'Final bill'}</Button> : null}
    </section> : bill.invoice ? <Alert tone="success">Final bill <strong>{bill.invoice.invoiceNumber}</strong>: {money.format(bill.invoice.total)}{bill.invoice.balanceAmount > 0 ? <> · balance <strong>{money.format(bill.invoice.balanceAmount)}</strong> to collect in Billing</> : ' · fully paid'}. {er ? <Button size="sm" variant="secondary" onClick={() => void openPrint(bill.invoice!.invoiceNumber)}>Print bill</Button> : null}</Alert> : null}

    {!moved ? <section className="ipb2__lines">
      <div className="ipb2__lines-head"><h3>Charges</h3><span>{activeLines.length} item{activeLines.length === 1 ? '' : 's'}{bill.lines.length > activeLines.length ? <label className="ipb2__show-removed"><input type="checkbox" checked={showRemoved} onChange={(e) => setShowRemoved(e.target.checked)} /> Show removed ({bill.lines.length - activeLines.length})</label> : null}</span></div>
      {bill.lines.length === 0 ? <p className="ipb2__muted">No charges yet. Use <strong>+ Add charge</strong>{er ? '' : <> or <strong>Add room rent</strong></>}.</p> : <table>
        <thead><tr><th>Date</th><th>Item</th><th className="num">Qty</th><th className="num">Amount</th><th /></tr></thead>
        <tbody>{bill.lines.filter((l) => showRemoved || l.status !== 'cancelled').map((l) => <tr key={l.id} className={l.status === 'cancelled' ? 'is-cancelled' : l.status === 'in_package' ? 'is-in-package' : ''}>
          <td className="nowrap">{new Date(`${l.chargeDate}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}</td>
          <td>{l.description}<small>{headLabel(l.head) || l.category}{l.status === 'cancelled' ? ' · cancelled' : l.status === 'in_package' ? ' · in package' : ''}</small></td>
          <td className="num">{l.quantity}</td>
          <td className="num">{l.status === 'in_package' ? <><s>{money.format(l.amount)}</s><small>in package</small></> : money.format(l.amount)}</td>
          <td className="num">{manage && open && l.status === 'active' && l.billHead !== 'package' && (l.category !== 'pharmacy' || !l.allocationId) ? <span className="ipb2__line-actions">{l.category !== 'room' && l.category !== 'pharmacy' ? <button type="button" className="ipb2__line-btn is-edit" onClick={() => { setEditing(l); setCharge({ ...blankCharge, head: (l.head ?? l.billHead ?? 'services') as typeof blankCharge.head, description: l.description, quantity: String(l.quantity), unitPrice: String(l.unitPrice), doctorId: l.doctorId ? String(l.doctorId) : '', chargeMasterId: null, gst: String(Number(l.gstRate ?? 0)) }); setPanel('charge'); }}>Edit</button> : null}<button type="button" className="ipb2__line-btn is-remove" onClick={() => { const reason = window.prompt(`Remove "${l.description}" from the bill? Give a reason:`)?.trim(); if (reason) void act(() => calls.cancelCharge(l.id, reason), 'Charge removed.'); }}>Remove</button></span> : null}</td>
        </tr>)}</tbody>
      </table>}
    </section> : null}

    {!moved && bill.byHead && bill.byHead.some((h) => h.amount > 0) ? <details className="ipb2__summary">
      <summary>Summary by heading</summary>
      <table><tbody>{bill.byHead.filter((h) => h.amount > 0).map((h) => <tr key={h.head}><td>{h.label}</td><td className="num">{money.format(h.amount)}</td></tr>)}</tbody></table>
    </details> : null}

    {panel === 'charge' ? <Modal open title={editing ? 'Edit charge' : 'Add charge'} onClose={() => { setPanel(null); setEditing(null); }}>
      <form className="ipc" onSubmit={(e) => void saveCharge(e)}>
        <p className="ipc__patient">{bill.admission.patientName} · {er ? `ER ${bill.admission.admissionNumber}` : bill.admission.admissionNumber}</p>

        {!editing ? <section className="ipc__section">
          <h4 className="ipc__label">Find in price list</h4>
          <div className="ipc__search">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input autoFocus value={priceSearch} placeholder="Type to search: nursing, oxygen, X-ray…" onChange={(e) => setPriceSearch(e.target.value)} aria-label="Search price list" />
          </div>
          {priceItems.length ? <ul className="ipc__results">{priceItems.map((item) => <li key={`${item.source ?? 'charge'}-${item.id}`}><button type="button" onClick={() => pickPrice(item)}><span>{item.name}<small>{headLabel(headOf(item.category)) || item.category}</small></span><strong>{money.format(item.unitPrice)}</strong></button></li>)}</ul> : null}
          {charge.chargeMasterId ? <div className="ipc__picked"><span>From price list: <strong>{charge.description}</strong> · {money.format(Number(charge.unitPrice))}</span><button type="button" onClick={() => setCharge({ ...charge, chargeMasterId: null })}>Change</button></div>
            : <>
              <h4 className="ipc__label ipc__label--sub">Common charges</h4>
              <div className="ipc__quick">{quick.map(([head, description]) => <button type="button" key={description} className={charge.description === description ? 'is-on' : ''} onClick={() => setCharge({ ...charge, head, description, chargeMasterId: null })}>{description}</button>)}</div>
            </>}
        </section> : null}

        <section className="ipc__section ipc__card">
          <label className="ipc__field">Description on the bill<input required disabled={!!charge.chargeMasterId} value={charge.description} onChange={(e) => setCharge({ ...charge, description: e.target.value })} placeholder="e.g. Oxygen (per hour)" /></label>
          <div className="ipc__calc">
            <label className="ipc__field">Quantity<input type="number" min="0.01" step="0.01" required value={charge.quantity} onChange={(e) => setCharge({ ...charge, quantity: e.target.value })} /></label>
            <span className="ipc__op" aria-hidden="true">×</span>
            <label className="ipc__field">Rate (₹)<input type="number" min="0" step="0.01" required disabled={!!charge.chargeMasterId} value={charge.unitPrice} placeholder="0.00" onChange={(e) => setCharge({ ...charge, unitPrice: e.target.value })} /></label>
            <span className="ipc__op" aria-hidden="true">=</span>
            <div className="ipc__field ipc__amount"><span>Amount</span><strong>{money.format(chargeTotal)}</strong></div>
          </div>
          <div className="ipc__meta">
            <label className="ipc__field">Bill heading<select value={charge.head} onChange={(e) => setCharge({ ...charge, head: e.target.value })}>{heads.map((h) => <option key={h.key} value={h.key}>{h.label}</option>)}</select></label>
            {!charge.chargeMasterId ? <label className="ipc__field">GST<select value={charge.gst} onChange={(e) => setCharge({ ...charge, gst: e.target.value })}>{GST_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label> : null}
            {DOCTOR_HEADS.has(charge.head) ? <label className="ipc__field">Doctor<select value={charge.doctorId} onChange={(e) => setCharge({ ...charge, doctorId: e.target.value })}><option value="">Select doctor</option>{doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label> : null}
          </div>
        </section>

        <footer className="ipc__foot">
          <div className="ipc__total"><span>{editing ? 'New amount' : 'Adds to bill'}</span><strong>{money.format(chargeTotal)}</strong></div>
          <Button type="button" variant="secondary" onClick={() => { setPanel(null); setEditing(null); }}>Cancel</Button>
          <Button type="submit" loading={busy} disabled={!charge.description.trim() || chargeTotal <= 0}>{editing ? 'Save changes' : 'Add to bill'}</Button>
        </footer>
      </form>
    </Modal> : null}

    {panel === 'medicine' ? <Modal open title={`Add medicine · ${bill.admission.patientName}`} onClose={() => setPanel(null)}>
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

    {panel === 'advance' ? <Modal open size="sm" title={`Record advance · ${bill.admission.patientName}`} onClose={() => setPanel(null)}>
      <form className="ipb2__form" onSubmit={(e) => void saveAdvance(e)}>
        <label className="ipb2__wide">Amount (₹)<input autoFocus type="number" min="0.01" step="0.01" required value={advance.amount} onChange={(e) => setAdvance({ ...advance, amount: e.target.value })} /></label>
        <label>Paid by<select value={advance.method} onChange={(e) => setAdvance({ ...advance, method: e.target.value })}>{PAY_METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label>Reference<input value={advance.reference} onChange={(e) => setAdvance({ ...advance, reference: e.target.value })} placeholder={advance.method === 'cash' ? 'Optional' : 'UPI / card / cheque no.'} /></label>
        <div className="ipb2__form-foot ipb2__wide"><Button type="button" variant="secondary" onClick={() => setPanel(null)}>Cancel</Button><Button type="submit" loading={busy}>Record advance</Button></div>
      </form>
    </Modal> : null}

    {panel === 'final' && !er ? <Modal open size="sm" title={`Final bill · ${bill.admission.patientName}`} onClose={() => setPanel(null)}>
      {!left ? <Alert tone="warning">Discharge the patient first (Inpatient &amp; Beds → Discharge). The final bill is made after discharge.</Alert> : <form className="ipb2__form" onSubmit={(e) => void saveFinal(e)}>
        <p className="ipb2__wide ipb2__muted">Charges {money.format(bill.totals.gross)} · advance paid {money.format(bill.totals.advances)}. Advances are applied automatically.</p>
        <label>Discount (₹)<input type="number" min="0" step="0.01" value={final.discount} onChange={(e) => setFinal({ ...final, discount: e.target.value })} /></label>
        <label>Extra tax (₹)<input type="number" min="0" step="0.01" value={final.tax} onChange={(e) => setFinal({ ...final, tax: e.target.value })} /></label>
        <p className="ipb2__wide">Balance after discount: <strong>{money.format(Math.max(0, bill.totals.gross - (Number(final.discount) || 0) + (Number(final.tax) || 0) - bill.totals.advances))}</strong></p>
        <div className="ipb2__form-foot ipb2__wide"><Button type="button" variant="secondary" onClick={() => setPanel(null)}>Cancel</Button><Button type="submit" loading={busy}>Make final bill</Button></div>
      </form>}
    </Modal> : null}

    {panel === 'final' && er ? <Modal open size="sm" title={`Emergency bill · ${bill.admission.patientName}`} onClose={() => setPanel(null)}>
      <form className="ipb2__form" onSubmit={(e) => void saveFinal(e)}>
        {!left ? <div className="ipb2__wide"><Alert tone="warning">The patient is still in the ER. Make the bill only if they are going home. If they will be admitted, don't: the charges move to the inpatient bill by themselves.</Alert></div> : null}
        <p className="ipb2__wide ipb2__muted">Charges {money.format(bill.totals.gross)} · advance paid {money.format(bill.totals.advances)} (taken off automatically).</p>
        <label className="ipb2__wide">Discount (₹)<input type="number" min="0" step="0.01" value={final.discount} onChange={(e) => setFinal({ ...final, discount: e.target.value })} /></label>
        <p className="ipb2__wide">To pay now: <strong>{money.format(erToPay)}</strong></p>
        {pays.map((p, i) => <div className="ipb2__wide ipb2__payrow" key={p.key} style={{ display: 'flex', gap: 8, alignItems: 'end' }}>
          <label style={{ flex: '0 0 40%' }}>{i === 0 ? 'Paid by' : 'and'}<select value={p.method} onChange={(e) => setPays((rows) => rows.map((r) => (r.key === p.key ? { ...r, method: e.target.value } : r)))}>{PAY_METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label style={{ flex: 1 }}>Amount (₹)<input type="number" min="0" step="0.01" value={p.amount} placeholder={pays.length === 1 ? erToPay.toFixed(2) : '0.00'} onChange={(e) => setPays((rows) => rows.map((r) => (r.key === p.key ? { ...r, amount: e.target.value } : r)))} /></label>
          {pays.length > 1 ? <Button type="button" size="sm" variant="ghost" onClick={() => setPays((rows) => rows.filter((r) => r.key !== p.key))}>×</Button> : null}
        </div>)}
        <p className="ipb2__wide"><button type="button" className="ipb2__link" onClick={() => setPays((rows) => [...rows, { key: Date.now(), method: 'upi', amount: '' }])}>+ Split payment (cash + UPI…)</button></p>
        <p className="ipb2__wide">{erPaying > erToPay + 0.009 ? <strong style={{ color: '#b42318' }}>Payment is more than the bill.</strong> : erPaying < erToPay ? <>Balance left to collect later: <strong>{money.format(round2(erToPay - erPaying))}</strong></> : <strong>Fully paid ✓</strong>}</p>
        <div className="ipb2__form-foot ipb2__wide"><Button type="button" variant="secondary" onClick={() => setPanel(null)}>Cancel</Button><Button type="submit" loading={busy} disabled={erPaying > erToPay + 0.009 || bill.totals.gross <= 0}>Make bill & print</Button></div>
      </form>
    </Modal> : null}

    {bill && !moved ? <PrintDocument><InpatientBillSheet bill={bill} letterhead={letterhead} /></PrintDocument> : null}
  </div>;
}
