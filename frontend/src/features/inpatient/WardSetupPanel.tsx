import { useEffect, useState, type FormEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { api, getErrorMessage } from '../../lib/api';

type SetupBed = { id: number; number: string; status: 'available' | 'occupied' | 'maintenance'; isActive: boolean; canDelete?: boolean };
type SetupWard = { id: number; code: string; name: string; wardType: string; floor: number; isActive: boolean; beds: SetupBed[] };
const WARD_TYPES = [['general', 'General ward'], ['private', 'Private room'], ['semi_private', 'Semi-private'], ['icu', 'ICU'], ['hdu', 'HDU'], ['nicu', 'NICU'], ['picu', 'PICU'], ['emergency', 'Emergency / observation'], ['daycare', 'Day care']];
const typeLabel = (t: string) => WARD_TYPES.find(([k]) => k === t)?.[1] ?? t;

/**
 * Add wards, add beds (several at once), rename, put a bed under maintenance, or switch a ward / bed off.
 * A bed added by mistake (never used by any patient) can be deleted; anything with history is only switched off.
 */
export function WardSetupPanel({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [wards, setWards] = useState<SetupWard[] | null>(null);
  const [form, setForm] = useState({ code: '', name: '', wardType: 'general', floor: '0', beds: '' });
  const [bedInput, setBedInput] = useState<Record<number, string>>({});
  const [editing, setEditing] = useState<{ kind: 'ward' | 'bed'; id: number; value: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = async () => setWards((await api.get<{ data: SetupWard[] }>('/inpatient/wards/setup')).data.data);
  useEffect(() => { void load().catch((e) => { setWards([]); setError(getErrorMessage(e, 'Unable to load wards')); }); }, []);
  const run = async (task: () => Promise<unknown>, done: string) => {
    setBusy(true); setError(''); setNotice('');
    try { await task(); await load(); onChanged(); setNotice(done); return true; } catch (e) { setError(getErrorMessage(e, 'Unable to save')); return false; } finally { setBusy(false); }
  };
  /**
   * Bed numbers always carry the ward code, so a bed is never confused with one in another ward:
   * in ICU, "1-3" or "01-03" → ICU-01, ICU-02, ICU-03; "5, 7" → ICU-05, ICU-07. Typing the code yourself is fine too.
   */
  const expand = (text: string, wardCode: string) => {
    const code = wardCode.trim().toUpperCase();
    const withCode = (label: string) => code ? `${code}-${label}` : label;
    return text.split(',').map((x) => x.trim()).filter(Boolean).flatMap((raw) => {
      const part = code ? raw.replace(new RegExp(`^${code.replace(/[-]/g, '\\-')}\\s*-?\\s*`, 'i'), '') : raw;
      const range = part.match(/^(\d+)\s*-\s*(\d+)$/);
      if (range) {
        const from = Number(range[1]), to = Number(range[2]);
        if (to >= from && to - from <= 99) {
          const width = Math.max(2, range[1].length, range[2].length);
          return Array.from({ length: to - from + 1 }, (_, i) => withCode(String(from + i).padStart(width, '0')));
        }
      }
      if (/^\d+$/.test(part)) return [withCode(part.padStart(2, '0'))];
      return [withCode(part.toUpperCase())];
    });
  };
  /** "Will add: ICU-01, ICU-02 … ICU-10 (10 beds)" so the names are clear before saving. */
  const preview = (text: string, wardCode: string) => {
    const list = expand(text, wardCode);
    if (!list.length) return null;
    const shown = list.length > 6 ? `${list.slice(0, 3).join(', ')} … ${list[list.length - 1]}` : list.join(', ');
    return <small className="ward-setup__preview">Will add: {shown} ({list.length} bed{list.length === 1 ? '' : 's'})</small>;
  };
  const addWard = async (event: FormEvent) => {
    event.preventDefault();
    const ok = await run(async () => {
      const ward = (await api.post<{ data: SetupWard }>('/inpatient/wards', { code: form.code.trim(), name: form.name.trim(), wardType: form.wardType, floor: Number(form.floor) || 0 })).data.data;
      const numbers = expand(form.beds, ward.code);
      if (numbers.length) await api.post(`/inpatient/wards/${ward.id}/beds`, { numbers });
    }, 'Ward added.');
    if (ok) setForm({ code: '', name: '', wardType: 'general', floor: '0', beds: '' });
  };
  return <div className="ward-setup-backdrop" role="presentation" onClick={onClose}>
    <section className="ward-setup" role="dialog" aria-modal="true" aria-labelledby="ward-setup-title" onClick={(e) => e.stopPropagation()}>
      <header className="ward-setup__head"><h2 id="ward-setup-title">Wards &amp; beds</h2><button type="button" onClick={onClose} aria-label="Close wards and beds">×</button></header>
      <p className="ward-setup__hint">Set the daily room rent for each ward under Inpatient billing → Room rates. Each bed number can be used only once in the hospital. A bed that was never used can be deleted; a used bed can only be switched off.</p>
      {error ? <Alert tone="error">{error}</Alert> : null}
      {notice ? <Alert tone="success">{notice}</Alert> : null}
      <form className="ward-setup__add" onSubmit={(e) => void addWard(e)}>
        <Input label="Code" required minLength={2} maxLength={40} pattern="[A-Za-z0-9_-]+" placeholder="PVT" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
        <Input label="Ward name" required minLength={2} maxLength={120} placeholder="Private Ward" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <Select label="Type" value={form.wardType} onChange={(e) => setForm({ ...form, wardType: e.target.value })} options={WARD_TYPES.map(([value, label]) => ({ value, label }))} />
        <Input label="Floor" type="number" min="0" max="200" value={form.floor} onChange={(e) => setForm({ ...form, floor: e.target.value })} />
        <div className="ward-setup__beds-field">
          <Input label="Beds (optional)" placeholder={`01-10 → ${form.code.trim().toUpperCase() || 'CODE'}-01 to -10`} value={form.beds} onChange={(e) => setForm({ ...form, beds: e.target.value })} />
          {form.code.trim() ? preview(form.beds, form.code) : null}
        </div>
        <Button type="submit" loading={busy} disabled={form.code.trim().length < 2 || form.name.trim().length < 2}>Add ward</Button>
      </form>
      {wards === null ? <p>Loading…</p> : wards.length === 0 ? <p className="ward-setup__hint">No wards yet.</p> : wards.map((ward) => <article key={ward.id} className={`ward-setup__ward${ward.isActive ? '' : ' is-off'}`}>
        <div className="ward-setup__ward-head">
          <span className="ward-setup__code">{ward.code}</span>
          {editing?.kind === 'ward' && editing.id === ward.id
            ? <input aria-label="Ward name" value={editing.value} maxLength={120} autoFocus onChange={(e) => setEditing({ ...editing, value: e.target.value })} />
            : <strong>{ward.name}<small> · {typeLabel(ward.wardType)} · floor {ward.floor}{ward.isActive ? '' : ' · not in use'}</small></strong>}
          <span className="ward-setup__actions">{editing?.kind === 'ward' && editing.id === ward.id
            ? <><Button size="sm" loading={busy} disabled={editing.value.trim().length < 2} onClick={() => void run(() => api.patch(`/inpatient/wards/${ward.id}`, { name: editing.value.trim() }), 'Ward renamed.').then((ok) => { if (ok) setEditing(null); })}>Save</Button><Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button></>
            : <><Button size="sm" variant="secondary" onClick={() => setEditing({ kind: 'ward', id: ward.id, value: ward.name })}>Rename</Button><Button size="sm" variant="ghost" loading={busy} onClick={() => void run(() => api.patch(`/inpatient/wards/${ward.id}`, { isActive: !ward.isActive }), ward.isActive ? 'Ward switched off.' : 'Ward back in use.')}>{ward.isActive ? 'Stop using' : 'Use again'}</Button></>}</span>
        </div>
        <ul className="ward-setup__beds">{ward.beds.map((bed) => <li key={bed.id} className={`is-${bed.isActive ? bed.status : 'off'}`}>
          {editing?.kind === 'bed' && editing.id === bed.id
            ? <><input aria-label="Bed number" value={editing.value} maxLength={40} autoFocus onChange={(e) => setEditing({ ...editing, value: e.target.value })} /><button type="button" onClick={() => void run(() => api.patch(`/inpatient/beds/${bed.id}`, { number: expand(editing.value.replace(/,/g, ' '), ward.code)[0] ?? editing.value.trim() }), 'Bed renamed.').then((ok) => { if (ok) setEditing(null); })}>Save</button></>
            : <><strong>{bed.number}</strong><small>{!bed.isActive ? 'off' : bed.status === 'occupied' ? 'patient' : bed.status === 'maintenance' ? 'maintenance' : 'free'}</small>
              {bed.status !== 'occupied' ? <span className="ward-setup__bed-actions">
                <button type="button" onClick={() => setEditing({ kind: 'bed', id: bed.id, value: bed.number })}>Rename</button>
                {bed.isActive ? <button type="button" onClick={() => void run(() => api.patch(`/inpatient/beds/${bed.id}`, { status: bed.status === 'maintenance' ? 'available' : 'maintenance' }), bed.status === 'maintenance' ? 'Bed is free again.' : 'Bed under maintenance.')}>{bed.status === 'maintenance' ? 'Ready' : 'Maintenance'}</button> : null}
                <button type="button" onClick={() => void run(() => api.patch(`/inpatient/beds/${bed.id}`, { isActive: !bed.isActive }), bed.isActive ? 'Bed switched off.' : 'Bed back in use.')}>{bed.isActive ? 'Off' : 'On'}</button>
                {bed.canDelete ? <button type="button" className="ward-setup__delete" title="Never used by a patient, so it can be removed" onClick={() => { if (window.confirm(`Delete bed ${bed.number} from ${ward.name}?`)) void run(() => api.delete(`/inpatient/beds/${bed.id}`), `Bed ${bed.number} deleted.`); }}>Delete</button> : null}
              </span> : null}</>}
        </li>)}</ul>
        {ward.isActive ? <div className="ward-setup__add-beds">
          <input aria-label={`Add beds to ${ward.name}`} placeholder={`Add beds: 01-10 or 01, 02 → ${ward.code}-01, ${ward.code}-02`} value={bedInput[ward.id] ?? ''} onChange={(e) => setBedInput((current) => ({ ...current, [ward.id]: e.target.value }))} />
          <Button size="sm" loading={busy} disabled={!(bedInput[ward.id] ?? '').trim()} onClick={() => void run(() => api.post(`/inpatient/wards/${ward.id}/beds`, { numbers: expand(bedInput[ward.id] ?? '', ward.code) }), 'Beds added.').then((ok) => { if (ok) setBedInput((current) => ({ ...current, [ward.id]: '' })); })}>Add beds</Button>
        </div> : null}
        {ward.isActive ? preview(bedInput[ward.id] ?? '', ward.code) : null}
      </article>)}
    </section>
  </div>;
}
