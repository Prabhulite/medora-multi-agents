import { useEffect, useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { getErrorMessage } from '../../lib/api';
import { inpatientApi, packagesApi, type BillHeadOption, type TreatmentPackage } from '../inpatient-billing/inpatient-billing.api';

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
/** Typical cover for a surgical package; the user can change it. */
const DEFAULT_COVER = ['bed', 'nursing', 'housekeeping', 'theatre', 'theatre_gases', 'surgeon', 'anaesthetist', 'assistant', 'consumables'];

/**
 * Fixed-price treatment packages (e.g. normal delivery, lap cholecystectomy). Applied on an inpatient bill, the package
 * line replaces the charges in the heads it covers; bed/nursing are covered only for the included days.
 */
export function PackagesTab({ canManage }: { canManage: boolean }) {
  const [rows, setRows] = useState<TreatmentPackage[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [showOff, setShowOff] = useState(false);
  const [editing, setEditing] = useState<TreatmentPackage | 'new' | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => { packagesApi.list(true).then((r) => { setRows(r); setError(''); }).catch((e) => setError(getErrorMessage(e, 'Unable to load packages'))); }, [reload]);
  const term = search.trim().toLowerCase();
  const shown = (rows ?? []).filter((r) => (showOff || r.isActive) && (!term || `${r.name} ${r.code}`.toLowerCase().includes(term)));
  const toggle = async (r: TreatmentPackage) => {
    try { await packagesApi.update(r.id, { isActive: !r.isActive }); setNotice(`${r.name} ${r.isActive ? 'switched off' : 'switched on'}.`); setReload((n) => n + 1); }
    catch (e) { setError(getErrorMessage(e, 'Unable to change the package')); }
  };
  return <>
    <div className="catalog-tab__head">
      <p className="medicines-page__lead">Fixed-price packages for inpatient bills. On the bill, the package replaces the charges it covers; anything outside it, and days beyond the included days, are billed as usual.</p>
      {canManage ? <Button onClick={() => setEditing('new')}>+ Add package</Button> : null}
    </div>
    {notice ? <Alert tone="success">{notice}</Alert> : null}
    {error ? <Alert tone="error">{error}</Alert> : null}
    <div className="medicines-page__bar">
      <input className="medicines-page__search" type="search" placeholder="Search package" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search package" />
      {canManage ? <label className="medicines-page__off"><input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} /> Show switched-off</label> : null}
      <span className="medicines-page__count">{(rows ?? []).filter((r) => r.isActive).length} packages</span>
    </div>
    <div className="medicines-page__table"><table>
      <thead><tr><th>Package</th><th className="num">Price</th><th className="num">Days</th><th>Covers</th><th>Not included</th><th aria-label="Actions" /></tr></thead>
      <tbody>
        {rows === null && !error ? <tr><td colSpan={6} className="medicines-page__empty">Loading…</td></tr> : null}
        {rows !== null && !shown.length ? <tr><td colSpan={6} className="medicines-page__empty">{rows.length ? 'Nothing matches.' : 'No packages yet. Add the packages the hospital offers, e.g. "Normal delivery – 2 days".'}</td></tr> : null}
        {shown.map((r) => <tr key={r.id} className={r.isActive ? '' : 'is-off'}>
          <td data-label="Package"><strong>{r.name}</strong>{r.isActive ? null : <span className="medicines-page__tag">Switched off</span>}<span className="catalog-tab__code">{r.code}{r.inclusions ? ` · ${r.inclusions}` : ''}</span></td>
          <td data-label="Price" className="num"><strong>{inr.format(r.price)}</strong>{r.gstRate ? <span className="catalog-tab__code">incl. {r.gstRate}% GST</span> : null}</td>
          <td data-label="Days" className="num">{r.includedDays}</td>
          <td data-label="Covers">{r.coveredLabels.join(', ')}</td>
          <td data-label="Not included">{r.exclusions || '—'}</td>
          <td className="medicines-page__actions">{canManage ? <><Button size="sm" variant="secondary" onClick={() => setEditing(r)}>Edit</Button><Button size="sm" variant={r.isActive ? 'ghost' : 'secondary'} onClick={() => void toggle(r)}>{r.isActive ? 'Switch off' : 'Switch on'}</Button></> : null}</td>
        </tr>)}
      </tbody>
    </table></div>
    {editing ? <PackageForm pkg={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(m) => { setEditing(null); setNotice(m); setReload((n) => n + 1); }} /> : null}
  </>;
}

function PackageForm({ pkg, onClose, onSaved }: { pkg: TreatmentPackage | null; onClose: () => void; onSaved: (m: string) => void }) {
  const [heads, setHeads] = useState<BillHeadOption[]>([]);
  const [form, setForm] = useState({ code: pkg?.code ?? '', name: pkg?.name ?? '', price: pkg ? String(pkg.price) : '', gstRate: String(pkg?.gstRate ?? 0), includedDays: pkg ? String(pkg.includedDays) : '2', inclusions: pkg?.inclusions ?? '', exclusions: pkg?.exclusions ?? '' });
  const [cover, setCover] = useState<string[]>(pkg?.coveredHeads ?? DEFAULT_COVER);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { inpatientApi.billHeads().then((h) => setHeads(h.filter((x) => x.key !== 'package'))).catch(() => setHeads([])); }, []);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.value });
  const save = async () => {
    if (form.name.trim().length < 2) { setError('Enter the package name'); return; }
    if (!pkg && !/^[A-Za-z0-9_.-]+$/.test(form.code.trim())) { setError('Code: letters, numbers, dot, dash or underscore'); return; }
    if (!(Number(form.price) > 0)) { setError('Enter the package price'); return; }
    if (!(Number(form.includedDays) >= 1)) { setError('Included days must be 1 or more'); return; }
    if (!cover.length) { setError('Tick at least one bill head the package covers'); return; }
    setBusy(true); setError('');
    const body = { name: form.name.trim(), price: Number(form.price), gstRate: Number(form.gstRate) || null, includedDays: Math.round(Number(form.includedDays)), coveredHeads: cover, inclusions: form.inclusions.trim() || null, exclusions: form.exclusions.trim() || null };
    try {
      if (pkg) await packagesApi.update(pkg.id, body); else await packagesApi.create({ ...body, code: form.code.trim() });
      onSaved(`${form.name.trim()} saved: ${inr.format(Number(form.price))} for ${body.includedDays} day${body.includedDays === 1 ? '' : 's'}.`);
    } catch (e) { setError(getErrorMessage(e, 'Unable to save the package')); setBusy(false); }
  };
  return <Modal open title={pkg ? `Edit ${pkg.name}` : 'Add package'} onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => void save()}>Save</Button></>}>
    <form className="medicines-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div className="medicines-form__row">
        <Input label="Package name" value={form.name} maxLength={160} autoFocus onChange={set('name')} placeholder="e.g. Normal delivery" />
        {pkg ? null : <Input label="Code" value={form.code} maxLength={40} onChange={set('code')} placeholder="e.g. PKG-NVD" />}
      </div>
      <div className="medicines-form__row">
        <Input label="Price (₹, incl. GST)" type="number" min="1" step="1" value={form.price} onChange={set('price')} />
        <Input label="Included days" type="number" min="1" step="1" value={form.includedDays} onChange={set('includedDays')} />
        <label className="ui-field"><span className="ui-field__label">GST %</span><select className="ui-field__input" value={form.gstRate} onChange={set('gstRate')}>{[0, 5, 12, 18].map((g) => <option key={g} value={g}>{g}%</option>)}</select></label>
      </div>
      <fieldset className="pkg-cover"><legend>Covers these bill heads</legend>
        {heads.map((h) => <label key={h.key}><input type="checkbox" checked={cover.includes(h.key)} onChange={(e) => setCover(e.target.checked ? [...cover, h.key] : cover.filter((x) => x !== h.key))} /> {h.label}</label>)}
      </fieldset>
      <Input label="What is included (shown to staff)" value={form.inclusions} maxLength={2000} onChange={set('inclusions')} placeholder="e.g. Ward bed, OT, surgeon & anaesthetist, routine medicines" />
      <Input label="Not included" value={form.exclusions} maxLength={2000} onChange={set('exclusions')} placeholder="e.g. Blood, implants, ICU, extra days" />
      <button type="submit" hidden />
    </form>
  </Modal>;
}
