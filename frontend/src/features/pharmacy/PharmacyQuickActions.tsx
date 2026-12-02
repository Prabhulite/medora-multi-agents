import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { hasPermission } from '../../lib/permissions';
import { DashboardIcon } from '../dashboard/DashboardPage';
import { addShortcut, toggleHiddenShortcut } from './shortcutPreferences';

const actions = [
  { id: 'dispense', label: 'Create Bill', hint: 'Select patient and medicines', to: '/pharmacy', icon: 'invoice', permission: 'pharmacy.inventory.update' },
  { id: 'stock', label: 'Add Medicine Stock', hint: 'Receive a batch', to: '/pharmacy?action=receive', icon: 'box', permission: 'pharmacy.inventory.create' },
  { id: 'find', label: 'Find Medicine', hint: 'Search inventory', to: '/pharmacy', icon: 'search' },
  { id: 'bills', label: 'View Recent Bills', hint: 'View or correct bills', to: '#pharmacy-bills', icon: 'card' },
  { id: 'low', label: 'Low Stock', hint: 'Reorder list', to: '/pharmacy?alert=low-stock', icon: 'activity' },
  { id: 'expiry', label: 'Expiring Soon', hint: 'Next 90 days', to: '/pharmacy?alert=expiring-stock', icon: 'calendar' },
  { id: 'return', label: 'Returns & Refunds', hint: 'Correct a bill', to: '/pharmacy?action=return', icon: 'invoice', permission: 'pharmacy.inventory.create' },
  { id: 'purchasing', label: 'Purchase Orders', hint: 'Orders and suppliers', to: '/pharmacy/procurement', icon: 'box', permission: 'pharmacy.procurement.view' },
] as const;
const extraActions = [
  { id: 'expired', label: 'Expired Stock', hint: 'Review expired batches', to: '/pharmacy?alert=expired-stock', icon: 'calendar' },
  { id: 'quarantine', label: 'Quarantined Stock', hint: 'Review held batches', to: '/pharmacy?alert=quarantined-stock', icon: 'shield' },
  { id: 'history', label: 'Dispense History', hint: 'Find patient issues', to: '/pharmacy?action=history', icon: 'queue' },
  { id: 'counter', label: 'Dispense Stock', hint: 'Issue from a batch', to: '/pharmacy?action=dispense', icon: 'pill', permission: 'pharmacy.inventory.update' },
  { id: 'import', label: 'Import Stock', hint: 'Upload stock sheet', to: '/pharmacy?action=import', icon: 'box', permission: 'pharmacy.inventory.create' },
  { id: 'tax', label: 'Medicine HSN & GST', hint: 'Review tax details', to: '/pharmacy?action=tax', icon: 'invoice', permission: 'pharmacy.inventory.create' },
  { id: 'suppliers', label: 'Suppliers', hint: 'View pharmacy suppliers', to: '/suppliers', icon: 'box', permission: 'pharmacy.procurement.view' },
] as const;

export function PharmacyQuickActions({ onCreateBill }: { onCreateBill: () => void }) {
  const { user } = useAuth();
  const key = `medora.pharmacy.hiddenActions.${user?.id ?? 'anonymous'}`;
  const addedKey = `medora.pharmacy.addedActions.${user?.id ?? 'anonymous'}`;
  const [hidden, setHidden] = useState<string[]>([]);
  const [added, setAdded] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  useEffect(() => { try { const saved = JSON.parse(localStorage.getItem(key) || '[]'); setHidden(Array.isArray(saved) ? saved : []); const savedAdded = JSON.parse(localStorage.getItem(addedKey) || '[]'); setAdded(Array.isArray(savedAdded) ? savedAdded : []); } catch { setHidden([]); setAdded([]); } }, [key, addedKey]);
  const toggle = (id: string) => setHidden((current) => { const next = toggleHiddenShortcut(current, id); try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* preference remains for this visit */ } return next; });
  const catalog = [...actions, ...extraActions].filter((item) => !('permission' in item) || hasPermission(user, item.permission));
  const available = catalog.filter((item) => actions.some((base) => base.id === item.id) || added.includes(item.id));
  const addable = catalog.filter((item) => !available.some((active) => active.id === item.id) || hidden.includes(item.id));
  const add = (id: string) => { const next = addShortcut(added, hidden, id); setAdded(next.added); setHidden(next.hidden); try { localStorage.setItem(addedKey, JSON.stringify(next.added)); localStorage.setItem(key, JSON.stringify(next.hidden)); } catch { /* preferences remain for this visit */ } setAdding(false); };
  return <section className="pd-section" aria-labelledby="pd-actions"><div className="pd-section__heading"><div><h2 id="pd-actions">Quick actions</h2><p>Everyday pharmacy tasks</p></div><div className="pd-shortcut-tools"><button type="button" className="pd-text-button" aria-expanded={adding} onClick={() => setAdding(!adding)}>+ Add shortcut</button><button type="button" className="pd-text-button" aria-pressed={editing} onClick={() => setEditing(!editing)}>{editing ? 'Done' : 'Edit'}</button></div></div>
    {adding && <div className="pd-shortcut-picker"><label htmlFor="pharmacy-shortcut-picker">Choose a pharmacy shortcut</label><select id="pharmacy-shortcut-picker" value="" onChange={(event) => { if (event.target.value) add(event.target.value); }}><option value="">Select a shortcut…</option>{addable.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select>{!addable.length && <small>All available shortcuts are already shown.</small>}</div>}
    <div className="pd-actions">{available.filter((item) => editing || !hidden.includes(item.id)).map((item) => {
      const body = <><span className="pd-action__icon"><DashboardIcon name={item.icon} /></span><span><strong>{item.label}</strong><small>{item.hint}</small></span></>;
      return editing ? <label key={item.id} className={`pd-action${hidden.includes(item.id) ? ' is-hidden' : ''}`}><input type="checkbox" checked={!hidden.includes(item.id)} onChange={() => toggle(item.id)} />{body}</label> : item.id === 'dispense' ? <button key={item.id} type="button" className="pd-action" onClick={onCreateBill}>{body}</button> : item.to.startsWith('#') ? <a key={item.id} href={item.to} className="pd-action">{body}</a> : <Link key={item.id} to={item.to} className="pd-action">{body}</Link>;
    })}</div>{!editing && available.every((item) => hidden.includes(item.id)) && <p className="pd-empty">No shortcuts selected. Choose Edit to show them.</p>}
  </section>;
}
