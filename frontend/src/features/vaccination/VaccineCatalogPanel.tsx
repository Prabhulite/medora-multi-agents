import { useEffect, useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { getErrorMessage } from '../../lib/api';
import { hasPermission } from '../../lib/permissions';
import { useAuth } from '../auth/AuthContext';
import { vaccinationApi, type Vaccine } from './vaccination.api';
import '../medicines/MedicinesPage.css';

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });

/** Vaccines the hospital gives, with the price per dose. Shown on the Vaccination page and under Medicines & Tests. */
export function VaccineCatalogPanel({ onChanged }: { onChanged?: () => void }) {
  const { user } = useAuth();
  const canManage = hasPermission(user, 'vaccination.manage');
  const [rows, setRows] = useState<Vaccine[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [showOff, setShowOff] = useState(false);
  const [editing, setEditing] = useState<Vaccine | 'new' | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    vaccinationApi.catalog().then((list) => { setRows([...list].sort((a, b) => a.name.localeCompare(b.name))); setError(''); })
      .catch((err) => setError(getErrorMessage(err, 'Unable to load vaccines')));
  }, [reload]);

  const changed = (message: string) => { setNotice(message); setReload((n) => n + 1); onChanged?.(); };
  const toggle = async (v: Vaccine) => {
    try { await vaccinationApi.updateVaccine(v.id, { isActive: !v.isActive }); changed(`${v.name} ${v.isActive ? 'switched off' : 'switched on again'}.`); }
    catch (err) { setError(getErrorMessage(err, 'Unable to change the vaccine')); }
  };
  const term = search.trim().toLowerCase();
  const shown = (rows ?? []).filter((v) => (showOff || v.isActive) && (!term || v.name.toLowerCase().includes(term) || v.code.toLowerCase().includes(term)));

  return <>
    <div className="catalog-tab__head">
      <p className="medicines-page__lead">Vaccines given here, with the price per dose filled in when recording a vaccination.</p>
      {canManage ? <Button onClick={() => setEditing('new')}>+ Add vaccine</Button> : null}
    </div>
    {notice ? <Alert tone="success">{notice}</Alert> : null}
    {error ? <Alert tone="error">{error}</Alert> : null}
    <div className="medicines-page__bar">
      <input className="medicines-page__search" type="search" placeholder="Search vaccine or code" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search vaccines" />
      <label className="medicines-page__off"><input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} /> Show switched-off</label>
      <span className="medicines-page__count">{(rows ?? []).filter((v) => v.isActive).length} vaccines in use</span>
    </div>
    <div className="medicines-page__table">
      <table>
        <thead><tr><th>Vaccine</th><th>Code</th><th className="num">Price per dose</th><th aria-label="Actions" /></tr></thead>
        <tbody>
          {rows === null && !error ? <tr><td colSpan={4} className="medicines-page__empty">Loading…</td></tr> : null}
          {rows && !shown.length ? <tr><td colSpan={4} className="medicines-page__empty">{term ? 'No vaccine matches.' : 'No vaccines yet.'}</td></tr> : null}
          {shown.map((v) => <tr key={v.id} className={v.isActive ? '' : 'is-off'}>
            <td data-label="Vaccine"><strong>{v.name}</strong>{v.isActive ? null : <span className="medicines-page__tag">Switched off</span>}</td>
            <td data-label="Code" className="medicines-page__code">{v.code}</td>
            <td data-label="Price" className="num">{v.price == null ? <span className="catalog-tab__muted">Not set</span> : inr.format(Number(v.price))}</td>
            <td className="medicines-page__actions">{canManage ? <>
              <Button size="sm" variant="secondary" onClick={() => setEditing(v)}>Edit</Button>
              <Button size="sm" variant={v.isActive ? 'ghost' : 'secondary'} onClick={() => void toggle(v)}>{v.isActive ? 'Switch off' : 'Switch on'}</Button>
            </> : null}</td>
          </tr>)}
        </tbody>
      </table>
    </div>
    {editing ? <VaccineForm vaccine={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(name, isNew) => { setEditing(null); changed(`${name} ${isNew ? 'added' : 'saved'}.`); }} /> : null}
  </>;
}

function VaccineForm({ vaccine, onClose, onSaved }: { vaccine: Vaccine | null; onClose: () => void; onSaved: (name: string, isNew: boolean) => void }) {
  const [form, setForm] = useState({ code: vaccine?.code ?? '', name: vaccine?.name ?? '', price: vaccine?.price == null ? '' : String(vaccine.price) });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const save = async () => {
    if (form.name.trim().length < 2) { setError('Enter the vaccine name'); return; }
    if (!vaccine && !form.code.trim()) { setError('Enter a short code, e.g. RAB or TT'); return; }
    if (form.price !== '' && !(Number(form.price) >= 0)) { setError('Price must be 0 or more'); return; }
    setBusy(true); setError('');
    const price = form.price === '' ? null : Number(form.price);
    try {
      if (vaccine) await vaccinationApi.updateVaccine(vaccine.id, { name: form.name.trim(), price });
      else await vaccinationApi.addVaccine({ code: form.code.trim(), name: form.name.trim(), price });
      onSaved(form.name.trim(), !vaccine);
    } catch (err) { setError(getErrorMessage(err, 'Unable to save the vaccine')); setBusy(false); }
  };
  return <Modal open title={vaccine ? `Edit ${vaccine.name}` : 'Add vaccine'} onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => void save()}>{vaccine ? 'Save' : 'Add vaccine'}</Button></>}>
    <form className="medicines-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Input label="Vaccine name" value={form.name} onChange={set('name')} maxLength={160} autoFocus placeholder="e.g. Anti-rabies vaccine" />
      <div className="medicines-form__row">
        {vaccine ? <Input label="Code" value={form.code} disabled readOnly /> : <Input label="Code" value={form.code} onChange={set('code')} maxLength={40} placeholder="e.g. RAB" />}
        <Input label="Price per dose (₹)" type="number" min="0" step="0.01" value={form.price} onChange={set('price')} placeholder="Optional" />
      </div>
      <button type="submit" hidden />
    </form>
  </Modal>;
}
