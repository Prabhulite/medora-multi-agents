import { useEffect, useState, type FormEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { api, getErrorMessage } from '../../lib/api';
import type { ServiceCategory } from '../../types';

type Category = ServiceCategory & { sortOrder?: number; isActive?: boolean };
const list = async () => (await api.get<{ data: Category[] }>('/service-categories')).data.data;

/** Add, rename or switch off service categories (e.g. Laboratory, Radiology, Procedures). Categories are never deleted. */
export function ServiceCategoriesPanel({ canEdit, onClose, onChanged }: { canEdit: boolean; onClose: () => void; onChanged: () => void }) {
  const [rows, setRows] = useState<Category[] | null>(null);
  const [form, setForm] = useState({ code: '', name: '', description: '' });
  const [editing, setEditing] = useState<{ id: number; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const refresh = async () => { setRows(await list()); onChanged(); };
  useEffect(() => { void list().then(setRows).catch((e) => { setRows([]); setError(getErrorMessage(e, 'Unable to load categories')); }); }, []);
  const run = async (task: () => Promise<unknown>, done: string) => {
    setBusy(true); setError(''); setNotice('');
    try { await task(); await refresh(); setNotice(done); return true; } catch (e) { setError(getErrorMessage(e, 'Unable to save the category')); return false; } finally { setBusy(false); }
  };
  const add = async (event: FormEvent) => {
    event.preventDefault();
    const ok = await run(() => api.post('/service-categories', { code: form.code.trim(), name: form.name.trim(), description: form.description.trim() || null, sortOrder: (rows?.length ?? 0) + 1, isActive: true }), 'Category added.');
    if (ok) setForm({ code: '', name: '', description: '' });
  };
  return <div className="svc-cat-backdrop" role="presentation" onClick={onClose}>
    <section className="svc-cat" role="dialog" aria-modal="true" aria-labelledby="svc-cat-title" onClick={(e) => e.stopPropagation()}>
      <header className="svc-cat__head"><h2 id="svc-cat-title">Service categories</h2><button type="button" onClick={onClose} aria-label="Close categories">×</button></header>
      <p className="svc-cat__hint">Group services for the OP bill, e.g. Laboratory, Radiology, Procedures, Nursing, Consumables.</p>
      {error ? <Alert tone="error">{error}</Alert> : null}
      {notice ? <Alert tone="success">{notice}</Alert> : null}
      {canEdit ? <form className="svc-cat__add" onSubmit={(e) => void add(e)}>
        <Input label="Code" required minLength={2} maxLength={40} pattern="[A-Za-z0-9._-]+" placeholder="LAB" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
        <Input label="Name" required minLength={2} maxLength={120} placeholder="Laboratory" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <Input label="Description" maxLength={255} placeholder="Optional" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        <Button type="submit" loading={busy} disabled={form.code.trim().length < 2 || form.name.trim().length < 2}>Add category</Button>
      </form> : null}
      {rows === null ? <p>Loading…</p> : rows.length === 0 ? <p className="svc-cat__hint">No categories yet.</p> : <ul className="svc-cat__list">{rows.map((row) => <li key={row.id} className={row.isActive === false ? 'is-off' : ''}>
        <span className="svc-cat__code">{row.code}</span>
        {editing?.id === row.id
          ? <input aria-label="Category name" value={editing.name} maxLength={120} autoFocus onChange={(e) => setEditing({ id: row.id, name: e.target.value })} />
          : <strong>{row.name}{row.isActive === false ? <small> · not in use</small> : null}</strong>}
        {canEdit ? <span className="svc-cat__actions">{editing?.id === row.id
          ? <><Button size="sm" loading={busy} disabled={editing.name.trim().length < 2} onClick={() => void run(() => api.put(`/service-categories/${row.id}`, { name: editing.name.trim() }), 'Category renamed.').then((ok) => { if (ok) setEditing(null); })}>Save</Button><Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button></>
          : <><Button size="sm" variant="secondary" onClick={() => setEditing({ id: row.id, name: row.name })}>Rename</Button><Button size="sm" variant="ghost" loading={busy} onClick={() => void run(() => api.put(`/service-categories/${row.id}`, { isActive: row.isActive === false }), row.isActive === false ? 'Category back in use.' : 'Category switched off.')}>{row.isActive === false ? 'Use again' : 'Stop using'}</Button></>}</span> : null}
      </li>)}</ul>}
    </section>
  </div>;
}
