import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { PrintDocument, printThen } from '../../components/print/PrintDocument';
import { getErrorMessage } from '../../lib/api';
import { useLetterhead } from '../../lib/hospital';
import { hasPermission } from '../../lib/permissions';
import { useAuth } from '../auth/AuthContext';
import { pharmacyApi, type InventoryBatch, type InventoryMedicationCandidate, type PharmacyBill, type PharmacyPatientCandidate } from './pharmacy.api';
import { PharmacyBillSheet } from './PharmacyBillSheet';
import { StockImportPanel } from './StockImportPanel';
import { selectScannedBatch } from './billingScan';
import { readBillingDraft, writeBillingDraft } from './billingDraftStorage';
import { highlightMatches } from './highlightMatches';
import './PharmacyInventoryPage.css';
import './PharmacyBillingPage.css';

type Line = { batch: InventoryBatch; quantity: number; withoutStock?: boolean };
type Payment = 'cash' | 'card' | 'upi' | 'bank_transfer' | 'credit';
type SavedBill = { id: number; invoiceNumber: string; total: number };
type BillDraft = { patientSearch: string; patient: PharmacyPatientCandidate | null; lines: Line[]; method: Payment; amount: string; reference: string; saved: SavedBill | null };
type BillTab = { id: string; label: string; busy?: boolean; hasWork?: boolean };
const money = (value: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(value);
function HighlightedText({ text, query }: { text: string; query: string }) {
  return <>{highlightMatches(text, query).map((part, index) => part.match ? <mark key={index}>{part.text}</mark> : <span key={index}>{part.text}</span>)}</>;
}

export function PharmacyBillingPage() {
  const { user } = useAuth();
  return <BillingTabs key={user?.id ?? 'anonymous'} userId={String(user?.id ?? 'anonymous')} />;
}

function BillingTabs({ userId }: { userId: string }) {
  const storageKey = `medora.pharmacy.tabs.${userId}`;
  const newTab = (): BillTab => ({ id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, label: 'New bill' });
  const [tabs, setTabs] = useState<BillTab[]>(() => {
    try { const data = JSON.parse(sessionStorage.getItem(storageKey) || '[]'); if (Array.isArray(data) && data.length && data.every((tab) => typeof tab.id === 'string' && typeof tab.label === 'string')) return data.map((tab) => ({ id: tab.id, label: tab.label, hasWork: !!tab.hasWork })); } catch { /* use a fresh tab */ }
    return [newTab()];
  });
  const [active, setActive] = useState(() => tabs[0].id);
  useEffect(() => { try { sessionStorage.setItem(storageKey, JSON.stringify(tabs.map(({ id, label, hasWork }) => ({ id, label, hasWork })))); } catch { /* tabs still work in this session */ } }, [storageKey, tabs]);
  const add = () => { const tab = newTab(); setTabs((current) => [...current, tab]); setActive(tab.id); };
  const close = (tab: BillTab) => {
    if (tab.busy || (tab.hasWork && !window.confirm(`Close ${tab.label}? Any unsaved draft in this tab will be discarded.`))) return;
    try { sessionStorage.removeItem(`${storageKey}.${tab.id}`); } catch { /* storage unavailable */ }
    const rest = tabs.filter((item) => item.id !== tab.id);
    if (!rest.length) { const replacement = newTab(); setTabs([replacement]); setActive(replacement.id); }
    else { setTabs(rest); if (active === tab.id) setActive(rest[0].id); }
  };
  return <div className="pb-tabs-page"><div className="pb-tabs" aria-label="Pharmacy bill tabs">{tabs.map((tab) => <div className={`pb-tab${active === tab.id ? ' is-active' : ''}`} key={tab.id}><button type="button" aria-current={active === tab.id ? 'page' : undefined} onClick={() => setActive(tab.id)}>{tab.label}</button><button type="button" className="pb-tab__close" aria-label={`Close ${tab.label}`} disabled={tab.busy} onClick={() => close(tab)}>×</button></div>)}<button type="button" className="pb-tab__add" onClick={add}>+ New bill</button></div><p className="pb-tabs-note">Held tabs are drafts in this browser session. Stock is not reserved until a bill is created.</p>{tabs.map((tab) => <div key={tab.id} hidden={active !== tab.id}><BillingWorkspace storageKey={`${storageKey}.${tab.id}`} onHold={add} onState={(label, busy, hasWork) => setTabs((current) => current.map((item) => item.id === tab.id && (item.label !== label || item.busy !== busy || item.hasWork !== hasWork) ? { ...item, label, busy, hasWork } : item))} /></div>)}</div>;
}

function BillingWorkspace({ storageKey, onHold, onState }: { storageKey: string; onHold: () => void; onState: (label: string, busy: boolean, hasWork: boolean) => void }) {
  const { user } = useAuth();
  const [draft] = useState<Partial<BillDraft>>(() => { try { return readBillingDraft<BillDraft>(sessionStorage, storageKey); } catch { return {}; } });
  const inputId = useId();
  const letterhead = useLetterhead();
  const [patientSearch, setPatientSearch] = useState(draft.patientSearch ?? '');
  const [patients, setPatients] = useState<PharmacyPatientCandidate[]>([]);
  const [patient, setPatient] = useState<PharmacyPatientCandidate | null>(draft.patient ?? null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<InventoryBatch[]>([]);
  const [unstocked, setUnstocked] = useState<InventoryMedicationCandidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [patientLoading, setPatientLoading] = useState(false);
  const [lines, setLines] = useState<Line[]>(Array.isArray(draft.lines) ? draft.lines : []);
  const [method, setMethod] = useState<Payment>(draft.method ?? 'cash');
  const [amount, setAmount] = useState(draft.amount ?? '');
  const [reference, setReference] = useState(draft.reference ?? '');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const saveLock = useRef(false);
  const [saved, setSaved] = useState<SavedBill | null>(draft.saved ?? null);
  const [printBill, setPrintBill] = useState<PharmacyBill | null>(null);
  const [importing, setImporting] = useState(false);
  const [inventoryVersion, setInventoryVersion] = useState(0);
  const searchInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    try { writeBillingDraft(sessionStorage, storageKey, { patientSearch, patient, lines, method, amount, reference, saved }); } catch { /* the current tab remains usable */ }
    onState(saved ? saved.invoiceNumber : patient?.fullName || 'New bill', saving, !saved && (!!patient || lines.length > 0 || !!patientSearch));
  }, [storageKey, patientSearch, patient, lines, method, amount, reference, saved, saving]);
  useEffect(() => {
    if (patient || patientSearch.trim().length < 2) { setPatients([]); setPatientLoading(false); return; }
    let active = true; setPatientLoading(true);
    const timer = window.setTimeout(() => { pharmacyApi.patients(patientSearch.trim()).then((rows) => { if (active) setPatients(rows); }).catch((err) => { if (active) setError(getErrorMessage(err, 'Unable to search patients')); }).finally(() => { if (active) setPatientLoading(false); }); }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [patientSearch, patient]);
  useEffect(() => {
    if (query.trim().length < 2) { setResults([]); setUnstocked([]); setSearching(false); return; }
    let active = true; setSearching(true);
    const timer = window.setTimeout(() => { Promise.all([pharmacyApi.inventoryWorklist(1, 25, query.trim(), null, true), pharmacyApi.catalogWithoutStock(query.trim())]).then(([data, catalog]) => { if (active) { setResults(data.items); setUnstocked(catalog); } }).catch((err) => { if (active) setError(getErrorMessage(err, 'Unable to search medicines')); }).finally(() => { if (active) setSearching(false); }); }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [query, inventoryVersion]);
  useEffect(() => {
    if (!printBill) return;
    const timer = window.setTimeout(() => printThen(() => setPrintBill(null)), 150);
    return () => window.clearTimeout(timer);
  }, [printBill]);
  const addBatch = (batch: InventoryBatch) => {
    setLines((current) => {
      const existing = current.find((line) => line.batch.id === batch.id);
      return existing ? current.map((line) => line.batch.id === batch.id ? { ...line, quantity: Math.min(line.quantity + 1, batch.quantity) } : line) : [...current, { batch, quantity: 1 }];
    });
    setQuery(''); setResults([]); setUnstocked([]); searchInput.current?.focus();
  };
  const addCatalogMedicine = (medicine: InventoryMedicationCandidate) => {
    setLines((current) => {
      const id = -medicine.id;
      if (current.some((line) => line.batch.id === id)) return current.map((line) => line.batch.id === id ? { ...line, quantity: Math.min(line.quantity + 1, 100000) } : line);
      const batch: InventoryBatch = { id, medicationId: medicine.id, medicationName: medicine.brandName, medicationCode: medicine.medicineCode, barcode: medicine.barcode, gstRate: medicine.gstRate == null ? null : Number(medicine.gstRate), batchNumber: 'No stock record', expiryDate: '', purchasePrice: 0, sellingPrice: 0, quantity: 100000, reorderLevel: 0, storageLocation: null, isQuarantined: false };
      return [...current, { batch, quantity: 1, withoutStock: true }];
    });
    setQuery(''); setResults([]); setUnstocked([]); searchInput.current?.focus();
  };
  const scan = async (event: FormEvent) => {
    event.preventDefault(); const term = query.trim(); if (!term) return;
    setSearching(true); setError('');
    try {
      const [data, catalog] = await Promise.all([pharmacyApi.inventoryWorklist(1, 25, term, null, true), pharmacyApi.catalogWithoutStock(term)]);
      const now = new Date();
      const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const exact = selectScannedBatch(data.items, term, today);
      const exactCatalog = catalog.filter((medicine) => medicine.barcode === term || medicine.medicineCode === term);
      if (exact && !exactCatalog.length) addBatch(exact);
      else if (!exact && exactCatalog.length === 1) addCatalogMedicine(exactCatalog[0]);
      else { setResults(data.items); setUnstocked(catalog); setNotice('Choose a medicine from the results.'); }
    } catch (err) { setError(getErrorMessage(err, 'Unable to find medicine')); } finally { setSearching(false); }
  };
  const total = lines.reduce((sum, line) => sum + line.batch.sellingPrice * line.quantity, 0);
  const paid = method === 'credit' ? 0 : Number(amount || 0);
  const invalidLines = lines.some((line) => !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > line.batch.quantity || (line.withoutStock && (!Number.isFinite(line.batch.sellingPrice) || line.batch.sellingPrice < 0.01)));
  const submit = async () => {
    if (!patient || !lines.length || invalidLines || saveLock.current) return;
    if (!Number.isFinite(paid) || paid < 0 || paid > total) { setError('Enter an amount received between zero and the bill total.'); return; }
    saveLock.current = true; setSaving(true); setError('');
    try { setSaved(await pharmacyApi.createDirectBill({ patientId: patient.id, items: lines.map((line) => line.withoutStock ? { medicationId: line.batch.medicationId, quantity: line.quantity, unitPrice: line.batch.sellingPrice } : { batchId: line.batch.id, quantity: line.quantity, expectedUnitPrice: line.batch.sellingPrice }), method, amountReceived: paid, reference: reference.trim() || null })); }
    catch (err) { setError(getErrorMessage(err, 'Unable to create the bill. Please check the items and try again.')); }
    finally { saveLock.current = false; setSaving(false); }
  };
  const newBill = () => { setPatient(null); setPatientSearch(''); setLines([]); setAmount(''); setReference(''); setMethod('cash'); setSaved(null); setNotice(''); setError(''); };
  const print = async () => { if (!saved) return; try { setPrintBill(await pharmacyApi.pharmacyBill(saved.id)); } catch (err) { setError(getErrorMessage(err, 'Unable to load bill for printing')); } };
  return <main className="pb-page">
    <header className="pb-header"><Link to="/pharmacy-dashboard">← Pharmacy dashboard</Link><div className="pb-header-actions">{!saved && <Button variant="secondary" disabled={saving} onClick={onHold}>Hold &amp; new bill</Button>}{hasPermission(user, 'pharmacy.inventory.create') && <Button variant="secondary" onClick={() => setImporting(true)}>Import stock from Excel</Button>}</div></header>
    {error && <div className="pb-message pb-message--error" role="alert">{error}</div>}{notice && <div className="pb-message" role="status">{notice}</div>}
    {saved ? <section className="pb-saved" role="status"><h2>Bill created</h2><p>Bill <strong>{saved.invoiceNumber}</strong> · {money(saved.total)}</p><div className="pb-actions"><Button variant="secondary" onClick={() => void print()}>Print bill</Button><Button onClick={newBill}>Create another bill</Button><Link to="/pharmacy-dashboard">Recent bills</Link></div></section> : <>
      <section className="pb-panel pb-patient"><div><h2>Patient</h2><p>Search by name or UHID and select a patient.</p></div><div><label htmlFor={`pb-patient-${inputId}`}>Patient name or UHID</label><input id={`pb-patient-${inputId}`} value={patientSearch} maxLength={80} onChange={(event) => { setPatient(null); setPatientSearch(event.target.value); }} placeholder="Search patient" />{patientLoading && <small role="status">Searching…</small>}{!patient && patients.length > 0 && <select aria-label="Choose patient" value="" onChange={(event) => { const selected = patients.find((row) => row.id === Number(event.target.value)); if (selected) { setPatient(selected); setPatientSearch(`${selected.fullName} (${selected.mrdNumber})`); } }}><option value="">Select a patient</option>{patients.map((row) => <option key={row.id} value={row.id}>{row.fullName} · {row.mrdNumber}{row.admissionNumber ? ` · admitted ${row.admissionNumber}` : ''}</option>)}</select>}{patient?.admissionNumber && <small>This creates a separate pharmacy bill for admitted patient {patient.admissionNumber}.</small>}</div></section>
      <div className="pb-layout"><section className="pb-panel pb-items"><div className="pb-panel-head"><div><h2>Medicines</h2><p>Scan a medicine code or barcode, or search by name.</p></div><span>{lines.length} items</span></div><form className="pb-search" onSubmit={(event) => void scan(event)}><label className="pb-sr-only" htmlFor={`pb-medicine-${inputId}`}>Search medicine or scan barcode</label><input ref={searchInput} id={`pb-medicine-${inputId}`} value={query} maxLength={80} onChange={(event) => { setQuery(event.target.value); setNotice(''); }} placeholder="Search medicine name or scan barcode" /><Button type="submit" variant="secondary" disabled={searching}>Search / scan</Button></form>
        {searching && <p className="pb-hint" role="status">Searching medicines…</p>}{!searching && query.trim().length >= 2 && !results.length && !unstocked.length && <p className="pb-hint" role="status">No medicines found. Try another name or code.</p>}{results.length > 0 && <div className="pb-results" aria-label="Available batches">{results.map((batch) => <button className="pb-result" type="button" key={batch.id} onClick={() => addBatch(batch)}><span><strong><HighlightedText text={batch.medicationName} query={query} /></strong><small>Batch <HighlightedText text={batch.batchNumber} query={query} /> · expiry {batch.expiryDate?.slice(0, 10)} · {batch.quantity} available</small></span><span>{money(batch.sellingPrice)} &nbsp; + Add</span></button>)}</div>}
        {unstocked.length > 0 && <div className="pb-results" aria-label="Price List medicines">{unstocked.map((medicine) => <button className="pb-result" type="button" key={medicine.id} onClick={() => addCatalogMedicine(medicine)}><span><strong><HighlightedText text={medicine.brandName} query={query} /></strong><small><HighlightedText text={medicine.medicineCode} query={query} /> · No stock record · enter price</small></span><span>+ Add</span></button>)}</div>}
        <div className="pb-table-wrap"><table><thead><tr><th>Medicine / batch</th><th>Expiry</th><th>Qty</th><th>Rate</th><th>GST %</th><th>Amount</th><th><span className="pb-sr-only">Remove</span></th></tr></thead><tbody>{lines.length ? lines.map((line) => <tr key={line.batch.id}><td><strong>{line.batch.medicationName}</strong><small>{line.batch.batchNumber}</small></td><td>{line.withoutStock ? '?' : line.batch.expiryDate?.slice(0, 10)}</td><td><input aria-label={`Quantity of ${line.batch.medicationName}, batch ${line.batch.batchNumber}`} type="number" min="1" max={line.batch.quantity} value={line.quantity} onChange={(event) => setLines((current) => current.map((item) => item.batch.id === line.batch.id ? { ...item, quantity: Number(event.target.value) } : item))} /><small>{line.withoutStock ? 'No stock recorded' : `${line.batch.quantity} available`}</small></td><td>{line.withoutStock ? <input aria-label={`Unit price of ${line.batch.medicationName}`} type="number" min="0.01" step="0.01" value={line.batch.sellingPrice || ''} onChange={(event) => setLines((current) => current.map((item) => item.batch.id === line.batch.id ? { ...item, batch: { ...item.batch, sellingPrice: Number(event.target.value) } } : item))} placeholder="Price" /> : money(line.batch.sellingPrice)}</td><td>{line.batch.gstRate == null ? 'Not set' : `${line.batch.gstRate}%`}</td><td><strong>{money(line.batch.sellingPrice * line.quantity)}</strong></td><td><button className="pb-remove" type="button" onClick={() => setLines((current) => current.filter((item) => item.batch.id !== line.batch.id))}>Remove</button></td></tr>) : <tr><td colSpan={7} className="pb-empty">No medicines added yet. Search or scan to begin.</td></tr>}</tbody></table></div><p className="pb-hint">GST is included in the rate and amount. Items without stock require a price and are recorded for stock correction; system stock is not reduced.</p></section>
      <aside className="pb-panel pb-payment"><h2>Bill summary</h2><div className="pb-summary-row"><span>Items</span><strong>{lines.reduce((sum, line) => sum + line.quantity, 0)}</strong></div><div className="pb-summary-row pb-total"><span>Estimated total</span><strong>{money(total)}</strong></div><label htmlFor={`pb-method-${inputId}`}>Payment method</label><select id={`pb-method-${inputId}`} value={method} onChange={(event) => setMethod(event.target.value as Payment)}><option value="cash">Cash</option><option value="card">Card</option><option value="upi">UPI</option><option value="bank_transfer">Bank transfer</option><option value="credit">Credit</option></select>{method !== 'credit' && <><label htmlFor={`pb-paid-${inputId}`}>Amount received</label><input id={`pb-paid-${inputId}`} type="number" min="0" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.00" /><button type="button" className="pb-link" onClick={() => setAmount(total.toFixed(2))}>Use full amount</button><label htmlFor={`pb-reference-${inputId}`}>Payment reference (optional)</label><input id={`pb-reference-${inputId}`} maxLength={120} value={reference} onChange={(event) => setReference(event.target.value)} /></>}<div className="pb-summary-row"><span>Estimated balance</span><strong>{money(Math.max(0, total - (Number.isFinite(paid) ? paid : 0)))}</strong></div><Button loading={saving} disabled={!patient || !lines.length || invalidLines} onClick={() => void submit()}>Create bill</Button>{lines.some((line) => line.withoutStock && line.batch.sellingPrice < 0.01) && <p>Enter a price for each medicine without a stock record.</p>}<p>Blank amount records no payment. A credit bill remains due.</p></aside></div>
    </>}
    {importing && <StockImportPanel onClose={() => setImporting(false)} onImported={(message) => { setImporting(false); setNotice(message); setInventoryVersion((value) => value + 1); }} />}
    {printBill && <PrintDocument><PharmacyBillSheet bill={printBill} letterhead={letterhead} /></PrintDocument>}
  </main>;
}
