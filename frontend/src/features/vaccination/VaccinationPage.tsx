import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../auth/AuthContext';
import { hasPermission } from '../../lib/permissions';
import { getErrorMessage } from '../../lib/api';
import { PatientSearchField } from '../../components/ui/PatientSearchField';
import { billingApi, type BillingInvoice } from '../billing/billing.api';
import { PatientBillPanel } from '../billing/PatientBillPanel';
import '../billing/BillingDashboardPage.css';
import { vaccinationApi, type Immunization, type Vaccine } from './vaccination.api';
import './VaccinationPage.css';

type DoseLine = { key: number; vaccineId: string; doseNumber: string; nextDueOn: string; lotNumber: string; price: string };
const today = () => new Date().toISOString().slice(0, 10);
const inr = (value: number) => `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
let lineKey = 0;
const blankLine = (): DoseLine => ({ key: ++lineKey, vaccineId: '', doseNumber: '1', nextDueOn: '', lotNumber: '', price: '' });

export function VaccinationPage() {
  const { user } = useAuth();
  const canBill = hasPermission(user, 'billing.create');
  const canManage = hasPermission(user, 'vaccination.manage');
  const [vaccines, setVaccines] = useState<Vaccine[]>([]);
  const [records, setRecords] = useState<Immunization[]>([]);
  const [report, setReport] = useState<Immunization[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [patientId, setPatientId] = useState<number | null>(null);
  const [administeredOn, setAdministeredOn] = useState(today());
  const [remarks, setRemarks] = useState('');
  const [lines, setLines] = useState<DoseLine[]>([blankLine()]);
  const [makeBill, setMakeBill] = useState(true);
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'card' | 'upi'>('cash');
  const [received, setReceived] = useState('');
  const [bill, setBill] = useState<BillingInvoice | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [priceEdits, setPriceEdits] = useState<Record<number, string>>({});
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [filterVaccine, setFilterVaccine] = useState('');

  async function refresh() {
    const [catalog, entries] = await Promise.all([vaccinationApi.catalog(), vaccinationApi.records()]);
    setVaccines(catalog); setRecords(entries);
  }
  useEffect(() => { void refresh().catch((e) => setError(getErrorMessage(e, 'Could not load vaccination data'))); }, []);

  const activeVaccines = vaccines.filter((v) => v.isActive);
  const updateLine = (key: number, patch: Partial<DoseLine>) => setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  const pickVaccine = (key: number, vaccineId: string) => {
    const vaccine = vaccines.find((v) => String(v.id) === vaccineId);
    updateLine(key, { vaccineId, price: vaccine?.price == null ? '' : String(vaccine.price) });
  };
  const total = lines.reduce((sum, line) => sum + (Number(line.price) || 0), 0);

  async function saveRecords(event: FormEvent) {
    event.preventDefault(); setError(''); setNotice('');
    if (!patientId) { setError('Select the patient first.'); return; }
    const filled = lines.filter((line) => line.vaccineId);
    if (!filled.length) { setError('Choose at least one vaccine.'); return; }
    if (makeBill && canBill && filled.some((line) => line.price.trim() === '' || Number(line.price) < 0)) { setError('Enter the price for every vaccine, or untick "Create bill".'); return; }
    setBusy(true);
    try {
      const saved = await vaccinationApi.addRecords({
        patientId, administeredOn, remarks: remarks || null,
        items: filled.map((line) => ({ vaccineId: Number(line.vaccineId), doseNumber: Number(line.doseNumber), nextDueOn: line.nextDueOn || null, lotNumber: line.lotNumber || null })),
      });
      let message = `${saved.length} vaccination${saved.length > 1 ? 's' : ''} recorded.`;
      if (makeBill && canBill) {
        const invoice = await billingApi.createInvoice({
          patientId, dueDate: null, notes: `Vaccination | Date: ${administeredOn}`,
          items: filled.map((line) => {
            const vaccine = vaccines.find((v) => String(v.id) === line.vaccineId);
            return { chargeId: null, description: `Vaccine: ${vaccine?.name ?? 'Vaccine'} (dose ${line.doseNumber})`, quantity: 1, unitPrice: Number(line.price) };
          }),
        });
        const paid = Math.min(Number(received) || 0, total);
        if (paid > 0) await billingApi.recordPayment({ invoiceId: invoice.id, amount: paid, method: paymentMethod, reference: `Vaccination ${invoice.invoiceNumber}` });
        const fresh = (await billingApi.listInvoices(patientId).catch(() => [])).find((row) => row.id === invoice.id);
        setBill(fresh ?? invoice);
        message += ` Bill ${invoice.invoiceNumber} created.`;
      }
      setLines([blankLine()]); setRemarks(''); setReceived('');
      await refresh();
      setNotice(message);
    } catch (e) { setError(getErrorMessage(e, 'Could not save the vaccinations')); } finally { setBusy(false); }
  }

  async function saveVaccine(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try { await vaccinationApi.addVaccine({ code, name, price: price === '' ? null : Number(price) }); setCode(''); setName(''); setPrice(''); await refresh(); setNotice('Vaccine added to catalog.'); }
    catch (e) { setError(getErrorMessage(e, 'Could not add vaccine')); } finally { setBusy(false); }
  }
  async function updateVaccine(vaccine: Vaccine, patch: { price?: number | null; isActive?: boolean }) {
    setError(''); setNotice('');
    try { await vaccinationApi.updateVaccine(vaccine.id, patch); setPriceEdits((p) => { const next = { ...p }; delete next[vaccine.id]; return next; }); await refresh(); setNotice(`${vaccine.name} updated.`); }
    catch (e) { setError(getErrorMessage(e, 'Could not update vaccine')); }
  }
  async function loadReport(event: FormEvent) {
    event.preventDefault(); setError('');
    try { setReport(await vaccinationApi.report({ from: from || undefined, to: to || undefined, vaccineId: filterVaccine ? Number(filterVaccine) : undefined })); }
    catch (e) { setError(getErrorMessage(e, 'Could not load report')); }
  }
  const rows = report ?? records;

  return <main className="vaccination-page">
    <header><h1>Vaccination</h1><p>Record one or more vaccines for a patient and bill them in the same step.</p></header>
    {error && <p role="alert" className="vaccination-error">{error}</p>}{notice && <p role="status" className="vaccination-notice">{notice}</p>}

    {hasPermission(user, 'vaccination.record') && <section><h2>Record vaccination</h2><form onSubmit={saveRecords}>
      <div className="vaccination-form">
        <label>Patient<PatientSearchField onSelect={(patient) => setPatientId(patient.id)} /></label>
        <label>Given on<input required type="date" max={today()} value={administeredOn} onChange={(e) => setAdministeredOn(e.target.value)} /></label>
        <label>Remarks<input maxLength={500} value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Optional" /></label>
      </div>
      <div className="vaccination-table-wrap"><table className="vaccination-lines">
        <thead><tr><th>Vaccine</th><th>Dose no.</th><th>Next due</th><th>Lot no.</th>{canBill ? <th>Price (₹)</th> : null}<th /></tr></thead>
        <tbody>{lines.map((line) => <tr key={line.key}>
          <td><select value={line.vaccineId} onChange={(e) => pickVaccine(line.key, e.target.value)}><option value="">Select vaccine</option>{activeVaccines.map((v) => <option key={v.id} value={v.id}>{v.name} ({v.code})</option>)}</select></td>
          <td><input type="number" min="1" max="100" value={line.doseNumber} onChange={(e) => updateLine(line.key, { doseNumber: e.target.value })} /></td>
          <td><input type="date" min={administeredOn} value={line.nextDueOn} onChange={(e) => updateLine(line.key, { nextDueOn: e.target.value })} /></td>
          <td><input maxLength={120} value={line.lotNumber} onChange={(e) => updateLine(line.key, { lotNumber: e.target.value })} /></td>
          {canBill ? <td><input type="number" min="0" step="0.01" value={line.price} onChange={(e) => updateLine(line.key, { price: e.target.value })} placeholder="0.00" /></td> : null}
          <td>{lines.length > 1 ? <button type="button" className="vaccination-link" onClick={() => setLines((current) => current.filter((l) => l.key !== line.key))}>Remove</button> : null}</td>
        </tr>)}</tbody>
      </table></div>
      <button type="button" className="vaccination-add" onClick={() => setLines((current) => [...current, blankLine()])}>+ Add another vaccine</button>

      {canBill ? <div className="vaccination-bill">
        <label className="vaccination-check"><input type="checkbox" checked={makeBill} onChange={(e) => setMakeBill(e.target.checked)} /> Create bill</label>
        {makeBill ? <>
          <strong>Total {inr(total)}</strong>
          <label>Received<input type="number" min="0" step="0.01" value={received} onChange={(e) => setReceived(e.target.value)} placeholder={total ? String(total) : '0'} /></label>
          <label>Paid by<select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as 'cash' | 'card' | 'upi')}><option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option></select></label>
        </> : null}
      </div> : null}
      <div className="vaccination-actions"><button disabled={busy || !patientId}>{busy ? 'Saving…' : makeBill && canBill ? 'Save and bill' : 'Save'}</button></div>
    </form></section>}

    <section><h2>Vaccine catalog</h2>
      {canManage && <form onSubmit={saveVaccine} className="vaccination-form">
        <label>Code<input required maxLength={40} value={code} onChange={(e) => setCode(e.target.value)} /></label>
        <label>Name<input required maxLength={160} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>Price per dose (₹)<input type="number" min="0" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Optional" /></label>
        <button disabled={busy}>Add vaccine</button>
      </form>}
      <div className="vaccination-table-wrap"><table>
        <thead><tr><th>Vaccine</th><th>Code</th><th>Price per dose</th><th>Status</th></tr></thead>
        <tbody>{vaccines.map((v) => <tr key={v.id}>
          <td>{v.name}</td><td>{v.code}</td>
          <td>{canManage ? <span className="vaccination-price">
            <input type="number" min="0" step="0.01" value={priceEdits[v.id] ?? (v.price == null ? '' : String(v.price))} placeholder="Not set" onChange={(e) => setPriceEdits((p) => ({ ...p, [v.id]: e.target.value }))} />
            {priceEdits[v.id] !== undefined ? <button type="button" className="vaccination-link" onClick={() => void updateVaccine(v, { price: priceEdits[v.id] === '' ? null : Number(priceEdits[v.id]) })}>Save</button> : null}
          </span> : v.price == null ? '—' : inr(v.price)}</td>
          <td>{v.isActive ? 'Active' : 'Inactive'}{canManage ? <> · <button type="button" className="vaccination-link" onClick={() => void updateVaccine(v, { isActive: !v.isActive })}>{v.isActive ? 'Deactivate' : 'Activate'}</button></> : null}</td>
        </tr>)}</tbody>
      </table>{vaccines.length === 0 && <p>No vaccines in catalog.</p>}</div>
    </section>

    <section><h2>Immunization list and report</h2><form onSubmit={loadReport} className="vaccination-form"><label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label><label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label><label>Vaccine<select value={filterVaccine} onChange={(e) => setFilterVaccine(e.target.value)}><option value="">All vaccines</option>{vaccines.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></label><button>Run report</button>{report && <button type="button" onClick={() => setReport(null)}>Clear filters</button>}</form>
      <div className="vaccination-table-wrap"><table><thead><tr><th>Patient</th><th>UHID</th><th>Vaccine</th><th>Dose</th><th>Administered</th><th>Next due</th><th>Lot</th><th>Remarks</th></tr></thead><tbody>{rows.map((r) => <tr key={r.id}><td>{r.firstName} {r.lastName}</td><td>{r.mrdNumber}</td><td>{r.vaccineName}</td><td>{r.doseNumber}</td><td>{r.administeredOn}</td><td>{r.nextDueOn || '—'}</td><td>{r.lotNumber || '—'}</td><td>{r.remarks || '—'}</td></tr>)}</tbody></table>{rows.length === 0 && <p>No immunization records found.</p>}</div>
    </section>
    {bill ? <PatientBillPanel invoice={bill} onClose={() => setBill(null)} autoPrint /> : null}
  </main>;
}
