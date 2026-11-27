import { useEffect, useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { getErrorMessage } from '../../lib/api';
import { proceduresApi, type SurgeryProcedure } from '../surgery/procedures.api';

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const RATE_FIELDS: Array<[keyof SurgeryProcedure, string]> = [['surgeonFee', 'Surgeon fee'], ['anaesthetistFee', 'Anaesthetist fee'], ['assistantFee', 'Assistant surgeon'], ['theatreCharge', 'Theatre charges'], ['consumablesCharge', 'OT consumables']];

/**
 * Operation price list: for each operation the surgeon, anaesthetist, assistant, theatre and consumables charges.
 * Choosing the operation on a surgery bill fills these five lines (they can still be changed on the bill).
 */
export function SurgeryRatesTab({ canManage }: { canManage: boolean }) {
  const [rows, setRows] = useState<SurgeryProcedure[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [showOff, setShowOff] = useState(false);
  const [editing, setEditing] = useState<SurgeryProcedure | 'new' | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => { proceduresApi.list(true).then((r) => { setRows(r); setError(''); }).catch((e) => setError(getErrorMessage(e, 'Unable to load operations'))); }, [reload]);
  const term = search.trim().toLowerCase();
  const shown = (rows ?? []).filter((r) => (showOff || r.isActive) && (!term || r.name.toLowerCase().includes(term)));
  const toggle = async (r: SurgeryProcedure) => {
    try { await proceduresApi.update(r.id, { isActive: !r.isActive }); setNotice(`${r.name} ${r.isActive ? 'switched off' : 'switched on'}.`); setReload((n) => n + 1); }
    catch (e) { setError(getErrorMessage(e, 'Unable to change the operation')); }
  };
  return <>
    <div className="catalog-tab__head">
      <p className="medicines-page__lead">Charges for each operation. On a surgery bill, choosing the operation fills these five lines; any rate can still be changed on the bill.</p>
      {canManage ? <Button onClick={() => setEditing('new')}>+ Add operation</Button> : null}
    </div>
    {notice ? <Alert tone="success">{notice}</Alert> : null}
    {error ? <Alert tone="error">{error}</Alert> : null}
    <div className="medicines-page__bar">
      <input className="medicines-page__search" type="search" placeholder="Search operation" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search operation" />
      {canManage ? <label className="medicines-page__off"><input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} /> Show switched-off</label> : null}
      <span className="medicines-page__count">{(rows ?? []).filter((r) => r.isActive).length} operations</span>
    </div>
    <div className="medicines-page__table"><table>
      <thead><tr><th>Operation</th>{RATE_FIELDS.map(([, l]) => <th key={l} className="num">{l}</th>)}<th className="num">Total</th><th aria-label="Actions" /></tr></thead>
      <tbody>
        {rows === null && !error ? <tr><td colSpan={8} className="medicines-page__empty">Loading…</td></tr> : null}
        {rows !== null && !shown.length ? <tr><td colSpan={8} className="medicines-page__empty">{rows.length ? 'Nothing matches.' : 'No operations yet. Add the operations the hospital does with their charges.'}</td></tr> : null}
        {shown.map((r) => <tr key={r.id} className={r.isActive ? '' : 'is-off'}>
          <td data-label="Operation"><strong>{r.name}</strong>{r.isActive ? null : <span className="medicines-page__tag">Switched off</span>}{r.notes ? <span className="catalog-tab__code">{r.notes}</span> : null}</td>
          {RATE_FIELDS.map(([k, l]) => <td key={k} data-label={l} className="num">{inr.format(Number(r[k]))}</td>)}
          <td data-label="Total" className="num"><strong>{inr.format(r.total)}</strong></td>
          <td className="medicines-page__actions">{canManage ? <><Button size="sm" variant="secondary" onClick={() => setEditing(r)}>Edit</Button><Button size="sm" variant={r.isActive ? 'ghost' : 'secondary'} onClick={() => void toggle(r)}>{r.isActive ? 'Switch off' : 'Switch on'}</Button></> : null}</td>
        </tr>)}
      </tbody>
    </table></div>
    {editing ? <ProcedureForm procedure={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(m) => { setEditing(null); setNotice(m); setReload((n) => n + 1); }} /> : null}
  </>;
}

function ProcedureForm({ procedure, onClose, onSaved }: { procedure: SurgeryProcedure | null; onClose: () => void; onSaved: (m: string) => void }) {
  const [name, setName] = useState(procedure?.name ?? '');
  const [notes, setNotes] = useState(procedure?.notes ?? '');
  const [rates, setRates] = useState<Record<string, string>>(() => Object.fromEntries(RATE_FIELDS.map(([k]) => [k, procedure ? String(procedure[k]) : ''])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const total = RATE_FIELDS.reduce((s, [k]) => s + (Number(rates[k]) || 0), 0);
  const save = async () => {
    if (name.trim().length < 2) { setError('Enter the operation name'); return; }
    if (RATE_FIELDS.some(([k]) => rates[k] !== '' && !(Number(rates[k]) >= 0))) { setError('Rates must be 0 or more'); return; }
    setBusy(true); setError('');
    const body = { name: name.trim(), notes: notes.trim() || null, ...Object.fromEntries(RATE_FIELDS.map(([k]) => [k, Math.round((Number(rates[k]) || 0) * 100) / 100])) };
    try {
      if (procedure) await proceduresApi.update(procedure.id, body); else await proceduresApi.create(body);
      onSaved(`${name.trim()} saved: ${inr.format(total)} in all.`);
    } catch (e) { setError(getErrorMessage(e, 'Unable to save the operation')); setBusy(false); }
  };
  return <Modal open title={procedure ? `Edit ${procedure.name}` : 'Add operation'} onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => void save()}>Save</Button></>}>
    <form className="medicines-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Input label="Operation" value={name} maxLength={150} autoFocus onChange={(e) => setName(e.target.value)} placeholder="e.g. Laparoscopic appendectomy" />
      <div className="medicines-form__row">{RATE_FIELDS.map(([k, l]) => <Input key={k} label={`${l} (₹)`} type="number" min="0" step="0.01" value={rates[k]} placeholder="0" onChange={(e) => setRates({ ...rates, [k]: e.target.value })} />)}</div>
      <Input label="Note (optional)" value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. includes mesh up to 15×15 cm" />
      <p className="medicines-page__lead" style={{ margin: 0 }}>Total: <strong>{inr.format(total)}</strong></p>
      <button type="submit" hidden />
    </form>
  </Modal>;
}
