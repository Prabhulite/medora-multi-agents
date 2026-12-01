import { useEffect, useMemo, useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { getErrorMessage } from '../../lib/api';
import { hasPermission } from '../../lib/permissions';
import { useAuth } from '../auth/AuthContext';
import { patientBillsApi, type BillTarget, type PatientBillRow } from './inpatient-billing.api';
import { BillEditor } from './BillEditor';
import { RoomRatesCard } from './RoomRatesCard';
import './InpatientBilling.css';

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const day = (v: string | null) => (v ? new Date(v).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

/** Where the patient is and where the bill stands, in words. */
function statusOf(r: PatientBillRow): string {
  if (r.billStatus === 'finalized') return 'Final bill made';
  if (r.kind === 'er') return r.stayStatus === 'waiting' ? 'In ER · waiting' : r.stayStatus === 'in_care' ? 'In ER · in care' : 'Left ER · bill pending';
  return r.stayStatus === 'discharged' ? 'Discharged · bill pending' : 'In hospital';
}

/**
 * Patient bills: one table of every running bill (patients in the ER, admitted patients, and discharged patients whose
 * final bill is still to be made). Edit opens the whole bill: every charge so far, add / edit / remove, advance, final
 * bill. An ER bill moves onto the inpatient bill by itself when the patient is admitted.
 */
export function PatientBillsPage() {
  const { user } = useAuth();
  const [rows, setRows] = useState<PatientBillRow[] | null>(null);
  const [show, setShow] = useState<'open' | 'all'>('open');
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<'all' | 'er' | 'ip'>('all');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<{ target: BillTarget; title: string } | null>(null);
  const [rates, setRates] = useState(false);

  const load = () => patientBillsApi.list(show).then((r) => { setRows(r); setError(''); }).catch((e) => setError(getErrorMessage(e, 'Unable to load patient bills')));
  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [show]);

  const list = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (rows ?? []).filter((r) => (kind === 'all' || r.kind === kind) && (!term || `${r.patientName} ${r.mrdNumber} ${r.number} ${r.place}`.toLowerCase().includes(term)));
  }, [rows, search, kind]);
  const totals = useMemo(() => ({
    er: (rows ?? []).filter((r) => r.kind === 'er' && r.billStatus !== 'finalized').length,
    ip: (rows ?? []).filter((r) => r.kind === 'ip' && r.billStatus !== 'finalized').length,
    due: (rows ?? []).reduce((s, r) => s + Math.max(0, r.balance), 0),
  }), [rows]);

  return <div className="pbills">
    <p className="ipb2__muted" style={{ margin: 0 }}>Everyone with a bill in progress: in the ER, admitted, or discharged with the final bill still to make. <strong>Edit</strong> shows every charge so far, where you can add, correct or remove charges, take an advance or make the final bill.</p>
    <div className="pbills__summary">
      <div><span>In ER</span><strong>{totals.er}</strong></div>
      <div><span>Admitted / bill pending</span><strong>{totals.ip}</strong></div>
      <div><span>Balance to collect</span><strong>{money.format(totals.due)}</strong></div>
    </div>
    <div className="pbills__bar">
      <input type="search" placeholder="Search name, UHID, ER / IP no, ward" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search patient bills" />
      <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} aria-label="Which bills" style={{ height: 38, borderRadius: 8, border: '1px solid #cfdad4', padding: '0 10px' }}>
        <option value="all">ER and inpatients</option><option value="er">ER only</option><option value="ip">Inpatients only</option>
      </select>
      <label><input type="checkbox" checked={show === 'all'} onChange={(e) => setShow(e.target.checked ? 'all' : 'open')} /> Show finished bills (last 60 days)</label>
      <div className="pbills__actions">
        <Button variant="secondary" onClick={() => void load()}>Refresh</Button>
        <Button variant="secondary" onClick={() => setRates(true)}>Room rates</Button>
      </div>
    </div>
    {error ? <Alert tone="error">{error}</Alert> : null}
    <div className="pbills__table"><table>
      <thead><tr><th>Patient</th><th>Bill</th><th>Where</th><th>Since</th><th>Status</th><th className="num">Charges</th><th className="num">Advance paid</th><th className="num">Balance</th><th aria-label="Actions" /></tr></thead>
      <tbody>
        {rows === null && !error ? <tr><td colSpan={9} className="ipb2__muted">Loading…</td></tr> : null}
        {rows !== null && list.length === 0 ? <tr><td colSpan={9} className="ipb2__muted">{rows.length ? 'Nothing matches.' : 'No bills in progress.'}</td></tr> : null}
        {list.map((r) => <tr key={`${r.kind}-${r.id}`}>
          <td><strong>{r.patientName}</strong><small>UHID {r.mrdNumber}</small></td>
          <td className="nowrap"><span className={`pbills__kind pbills__kind--${r.kind}`}>{r.kind === 'er' ? 'ER' : 'IP'}</span>{r.number}{r.invoiceNumber ? <small>Bill {r.invoiceNumber}</small> : null}</td>
          <td>{r.place}</td>
          <td className="nowrap">{day(r.since)}</td>
          <td>{statusOf(r)}<small>{r.lineCount} charge{r.lineCount === 1 ? '' : 's'}</small></td>
          <td className="num">{money.format(r.charges)}</td>
          <td className="num">{money.format(r.advances)}</td>
          <td className="num">{r.balance > 0 ? <span className="pbills__due">{money.format(r.balance)}</span> : r.balance < 0 ? <span className="pbills__credit">{money.format(-r.balance)} extra</span> : 'Nothing due'}</td>
          <td className="num"><Button size="sm" onClick={() => setEditing({ target: { kind: r.kind, id: r.id }, title: `${r.kind === 'er' ? 'ER' : 'Inpatient'} bill · ${r.patientName} · ${r.number}` })}>{r.billStatus === 'finalized' ? 'View' : 'Edit'}</Button></td>
        </tr>)}
      </tbody>
    </table></div>

    {editing ? <Modal open size="lg" title={editing.title} onClose={() => { setEditing(null); void load(); }} footer={<Button variant="secondary" onClick={() => { setEditing(null); void load(); }}>Close</Button>}>
      <BillEditor target={editing.target} onChanged={() => void load()} onOpen={(t) => setEditing({ target: t, title: 'Inpatient bill' })} />
    </Modal> : null}
    {rates ? <Modal open title="Room rates (per day)" onClose={() => setRates(false)} footer={<Button variant="secondary" onClick={() => setRates(false)}>Close</Button>}><RoomRatesCard canManage={hasPermission(user, 'inpatient_billing.manage')} /></Modal> : null}
  </div>;
}

export default PatientBillsPage;
