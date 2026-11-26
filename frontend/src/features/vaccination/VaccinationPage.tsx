import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../auth/AuthContext';
import { hasPermission } from '../../lib/permissions';
import { getErrorMessage } from '../../lib/api';
import { PatientSearchField } from '../../components/ui/PatientSearchField';
import { billingApi, type BillingInvoice } from '../billing/billing.api';
import { PatientBillPanel } from '../billing/PatientBillPanel';
import '../billing/BillingDashboardPage.css';
import { vaccinationApi, type Immunization, type Vaccine } from './vaccination.api';
import { VaccineCatalogPanel } from './VaccineCatalogPanel';
import { CollectPaymentPanel } from '../billing/CollectPaymentPanel';
import { Button } from '../../components/ui/Button';
import { Table, dateSorts, type TableColumn, type TableSort } from '../../components/ui/Table';

/** Who got which vaccine and whether their bill is paid. Newest first; "Unpaid first" brings dues to the top. */
const GIVEN_SORTS: TableSort<Immunization>[] = [
  ...dateSorts<Immunization>((r) => r.administeredOn),
  { key: 'unpaid', label: 'Unpaid first', compare: (a, b) => billRank(a) - billRank(b) || String(b.administeredOn).localeCompare(String(a.administeredOn)) },
];
function billRank(r: Immunization) { return !r.invoiceNumber ? 0 : Number(r.billBalance) > 0 ? 1 : 2; }
function givenColumns(actions?: { collect: (r: Immunization) => void; bill: (r: Immunization) => void }): TableColumn<Immunization>[] { return [
  { key: 'patient', header: 'Patient', render: (r) => <div><strong>{r.firstName} {r.lastName}</strong><div className="ui-table__cell-sub">UHID {r.mrdNumber}</div></div> },
  { key: 'vaccine', header: 'Vaccine', render: (r) => <div>{r.vaccineName}<div className="ui-table__cell-sub">Dose {r.doseNumber}{r.lotNumber ? ` · Lot ${r.lotNumber}` : ''}</div></div> },
  { key: 'given', header: 'Given on', render: (r) => showDate(r.administeredOn) },
  { key: 'next', header: 'Next due', render: (r) => (r.nextDueOn ? showDate(r.nextDueOn) : '—') },
  { key: 'bill', header: 'Bill', render: (r) => !r.invoiceNumber
    ? <span className="vacc-bill is-none">Not billed</span>
    : Number(r.billBalance) > 0
      ? <span className="vacc-bill is-due" title={r.invoiceNumber}>Due {inr(Number(r.billBalance))}<small>{r.invoiceNumber}</small></span>
      : <span className="vacc-bill is-paid" title={r.invoiceNumber}>Paid {inr(Number(r.billPaid))}<small>{r.invoiceNumber}</small></span> },
  { key: 'pay', header: '', render: (r) => !actions ? null
    : !r.invoiceNumber ? <Button size="sm" variant="secondary" onClick={() => actions.bill(r)}>Bill</Button>
      : Number(r.billBalance) > 0 ? <Button size="sm" onClick={() => actions.collect(r)}>Collect</Button> : null },
]; }
import './VaccinationPage.css';

type DoseLine = { key: number; vaccineId: string; doseNumber: string; nextDueOn: string; lotNumber: string; price: string };
const today = () => new Date().toISOString().slice(0, 10);
/** "2026-11-25T18:30:00.000Z" or "2026-11-25" → "25 Nov 2026" (the report showed the raw timestamp). */
const showDate = (value: string) => { const d = new Date(value.length === 10 ? `${value}T00:00:00` : value); return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }); };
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
  // Take payment on a due vaccination bill, or make the bill for one given without a bill.
  const [collect, setCollect] = useState<{ invoiceId: number; invoiceNumber: string; patientId: number; patientName: string; balance: number } | null>(null);
  const billMissed = async (r: Immunization) => {
    const vaccine = vaccines.find((v) => v.id === r.vaccineId);
    if (vaccine?.price == null) { setError(`Set the price of ${r.vaccineName} in the vaccine catalog first.`); return; }
    setError('');
    try {
      const day = String(r.administeredOn).slice(0, 10);
      const invoice = await billingApi.createInvoice({ patientId: r.patientId, dueDate: null, notes: `Vaccination | Date: ${day}`, items: [{ chargeId: null, description: `Vaccine: ${r.vaccineName} (dose ${r.doseNumber})`, quantity: 1, unitPrice: Number(vaccine.price), section: 'Vaccination' }] });
      setCollect({ invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber, patientId: r.patientId, patientName: `${r.firstName} ${r.lastName ?? ''}`.trim(), balance: Number(vaccine.price) });
      await refresh();
    } catch (e) { setError(getErrorMessage(e, 'Could not make the bill')); }
  };
  const givenCols = givenColumns(canBill ? {
    collect: (r) => setCollect({ invoiceId: Number(r.invoiceId), invoiceNumber: String(r.invoiceNumber), patientId: r.patientId, patientName: `${r.firstName} ${r.lastName ?? ''}`.trim(), balance: Number(r.billBalance) }),
    bill: (r) => void billMissed(r),
  } : undefined);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [filterVaccine, setFilterVaccine] = useState('');
  // One tab at a time: record, the immunization list / report, and the vaccine catalog.
  const canRecord = hasPermission(user, 'vaccination.record');
  const tabs: Array<{ key: 'record' | 'report' | 'catalog'; label: string }> = [
    ...(canRecord ? [{ key: 'record' as const, label: 'Record vaccination' }] : []),
    { key: 'report', label: 'Immunization report' },
    { key: 'catalog', label: canManage ? 'Vaccine catalog' : 'Vaccines' },
  ];
  const [tab, setTab] = useState<'record' | 'report' | 'catalog'>(canRecord ? 'record' : 'report');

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

  async function loadReport(event: FormEvent) {
    event.preventDefault(); setError('');
    try { setReport(await vaccinationApi.report({ from: from || undefined, to: to || undefined, vaccineId: filterVaccine ? Number(filterVaccine) : undefined })); }
    catch (e) { setError(getErrorMessage(e, 'Could not load report')); }
  }
  const rows = report ?? records;

  return <main className="vaccination-page">
    {error && <p role="alert" className="vaccination-error">{error}</p>}{notice && <p role="status" className="vaccination-notice">{notice}</p>}

    <div className="catalog-tabs" role="tablist" aria-label="Vaccination">
      {tabs.map((t) => <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} className={tab === t.key ? 'is-active' : ''} onClick={() => setTab(t.key)}>{t.label}</button>)}
    </div>

    {tab === 'record' && canRecord && <section><h2>Record vaccination</h2><form onSubmit={saveRecords}>
      <div className="vaccination-form">
        <div className="vaccination-form__patient"><PatientSearchField label="Patient ID" onSelect={(patient) => setPatientId(patient.id)} /></div>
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

    {tab === 'record' ? <section className="vaccination-given"><h2>Vaccinations given</h2>
      <Table columns={givenCols} rows={records} sortOptions={GIVEN_SORTS} rowKey={(r) => r.id} searchLabel="Patient" searchPlaceholder="Name, UHID or vaccine" searchText={(r) => `${r.firstName} ${r.lastName ?? ''} ${r.mrdNumber} ${r.vaccineName} ${r.invoiceNumber ?? ''}`} emptyMessage="No vaccinations recorded yet." />
      <p className="vaccination-given__note">Collect a due or bill a missed one in Billing &amp; Refunds (search the patient).</p>
    </section> : null}

    {tab === 'report' ? <section><h2>Immunization list and report</h2><form onSubmit={loadReport} className="vaccination-form"><label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label><label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label><label>Vaccine<select value={filterVaccine} onChange={(e) => setFilterVaccine(e.target.value)}><option value="">All vaccines</option>{vaccines.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></label><button>Run report</button>{report && <button type="button" onClick={() => setReport(null)}>Clear filters</button>}</form>
      <div className="vaccination-table-wrap"><table><thead><tr><th>Patient</th><th>UHID</th><th>Vaccine</th><th>Dose</th><th>Given on</th><th>Next due</th><th>Lot</th><th>Remarks</th></tr></thead><tbody>{rows.map((r) => <tr key={r.id}><td>{r.firstName} {r.lastName}</td><td>{r.mrdNumber}</td><td>{r.vaccineName}</td><td>{r.doseNumber}</td><td>{showDate(r.administeredOn)}</td><td>{r.nextDueOn ? showDate(r.nextDueOn) : '—'}</td><td>{r.lotNumber || '—'}</td><td>{r.remarks || '—'}</td></tr>)}</tbody></table>{rows.length === 0 && <p>No immunization records found.</p>}</div>
    </section> : null}

    {tab === 'catalog' ? <section className="vaccination-catalog"><VaccineCatalogPanel onChanged={() => void refresh().catch(() => undefined)} /></section> : null}
    {collect ? <CollectPaymentPanel {...collect} onClose={() => { setCollect(null); void refresh(); }} onDone={(message) => { setCollect(null); setNotice(message); void refresh(); }} /> : null}
    {bill ? <PatientBillPanel invoice={bill} onClose={() => setBill(null)} autoPrint /> : null}
  </main>;
}
