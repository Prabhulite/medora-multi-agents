import { useEffect, useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { api, getErrorMessage } from '../../lib/api';

interface Group { id: number; name: string; aliases: string; members: string; isActive: boolean }

/**
 * Drug families the allergy check uses: a patient allergic to the family, or to any medicine in it, cannot be
 * prescribed or given any medicine of that family. Clinicians can add families and medicines.
 */
export function AllergyGroupsTab({ canManage }: { canManage: boolean }) {
  const [rows, setRows] = useState<Group[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<Group | 'new' | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => { api.get<{ data: Group[] }>('/clinical/allergy-families').then((r) => { setRows(r.data.data); setError(''); }).catch((e) => setError(getErrorMessage(e, 'Unable to load allergy groups'))); }, [reload]);
  const toggle = async (g: Group) => {
    try { await api.patch(`/clinical/allergy-families/${g.id}`, { isActive: !g.isActive }); setNotice(`${g.name} ${g.isActive ? 'switched off' : 'switched on'}.`); setReload((n) => n + 1); }
    catch (e) { setError(getErrorMessage(e, 'Unable to change the group')); }
  };
  return <>
    <div className="catalog-tab__head">
      <p className="medicines-page__lead">A patient allergic to a group, or to any medicine in it, cannot be given any medicine of that group. Medicines are matched by name (brand names on the list also by their generic name).</p>
      {canManage ? <Button onClick={() => setEditing('new')}>+ Add group</Button> : null}
    </div>
    {notice ? <Alert tone="success">{notice}</Alert> : null}
    {error ? <Alert tone="error">{error}</Alert> : null}
    <div className="medicines-page__table"><table>
      <thead><tr><th>Group</th><th>Also called</th><th>Medicines in the group</th><th aria-label="Actions" /></tr></thead>
      <tbody>
        {rows === null && !error ? <tr><td colSpan={4} className="medicines-page__empty">Loading…</td></tr> : null}
        {rows?.map((g) => <tr key={g.id} className={g.isActive ? '' : 'is-off'}>
          <td data-label="Group"><strong>{g.name}</strong>{g.isActive ? null : <span className="medicines-page__tag">Switched off</span>}</td>
          <td data-label="Also called">{g.aliases || '—'}</td>
          <td data-label="Medicines" className="allergy-members">{g.members}</td>
          <td className="medicines-page__actions">{canManage ? <><Button size="sm" variant="secondary" onClick={() => setEditing(g)}>Edit</Button><Button size="sm" variant={g.isActive ? 'ghost' : 'secondary'} onClick={() => void toggle(g)}>{g.isActive ? 'Switch off' : 'Switch on'}</Button></> : null}</td>
        </tr>)}
      </tbody>
    </table></div>
    {editing ? <GroupForm group={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(m) => { setEditing(null); setNotice(m); setReload((n) => n + 1); }} /> : null}
  </>;
}

function GroupForm({ group, onClose, onSaved }: { group: Group | null; onClose: () => void; onSaved: (message: string) => void }) {
  const [name, setName] = useState(group?.name ?? '');
  const [aliases, setAliases] = useState(group?.aliases ?? '');
  const [members, setMembers] = useState(group?.members ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    if (name.trim().length < 2) { setError('Enter the group name'); return; }
    if (members.trim().length < 2) { setError('List at least one medicine'); return; }
    setBusy(true); setError('');
    try {
      const body = { name: name.trim(), aliases, members };
      if (group) await api.patch(`/clinical/allergy-families/${group.id}`, body); else await api.post('/clinical/allergy-families', body);
      onSaved(`${name.trim()} saved. The allergy check uses it within a minute.`);
    } catch (e) { setError(getErrorMessage(e, 'Unable to save the group')); setBusy(false); }
  };
  return <Modal open title={group ? `Edit ${group.name}` : 'Add allergy group'} onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => void save()}>Save</Button></>}>
    <form className="medicines-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Input label="Group name" value={name} maxLength={80} autoFocus onChange={(e) => setName(e.target.value)} placeholder="e.g. Carbapenems" />
      <Input label="Also called (optional)" value={aliases} maxLength={500} onChange={(e) => setAliases(e.target.value)} placeholder="Other names staff write for the allergy, separated by commas" />
      <label className="catalog-form__params"><span>Medicines in the group <small>generic names, separated by commas</small></span>
        <textarea rows={5} value={members} onChange={(e) => setMembers(e.target.value)} placeholder="e.g. meropenem, imipenem, ertapenem" /></label>
      <button type="submit" hidden />
    </form>
  </Modal>;
}
