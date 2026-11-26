import { useEffect, useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { getErrorMessage } from '../../lib/api';
import { GST_OPTIONS } from '../../lib/gst';
import { pharmacyApi, type MedicineTaxRow } from './pharmacy.api';

/**
 * Set the HSN code and GST % printed on pharmacy bills for each medicine. MRP stays GST-inclusive.
 * Medicines can be ticked and given the same HSN / GST in one save.
 */
export function MedicineTaxPanel({ onClose }: { onClose: () => void }) {
  const [rows, setRows] = useState<MedicineTaxRow[]>([]);
  const [search, setSearch] = useState('');
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [edits, setEdits] = useState<Record<number, { hsn: string; gst: string }>>({});
  const [savingId, setSavingId] = useState<number | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulk, setBulk] = useState({ hsn: '', gst: '' });
  const [bulkSaving, setBulkSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const timer = window.setTimeout(() => { pharmacyApi.medicationTax(search).then(setRows).catch((e) => setError(getErrorMessage(e))); }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const valueOf = (row: MedicineTaxRow) => edits[row.id] ?? { hsn: row.hsnCode ?? '', gst: row.gstRate === null ? '' : String(row.gstRate) };
  const shown = onlyMissing ? rows.filter((row) => !row.hsnCode || row.gstRate === null) : rows;
  const allShownSelected = shown.length > 0 && shown.every((row) => selected.has(row.id));
  const toggle = (id: number) => setSelected((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const toggleAllShown = () => setSelected((current) => {
    const next = new Set(current);
    if (allShownSelected) shown.forEach((row) => next.delete(row.id)); else shown.forEach((row) => next.add(row.id));
    return next;
  });

  const save = async (row: MedicineTaxRow) => {
    const v = valueOf(row);
    setSavingId(row.id); setError(''); setNotice('');
    try {
      const saved = await pharmacyApi.updateMedicationTax(row.id, { hsnCode: v.hsn.trim() || null, gstRate: v.gst === '' ? null : Number(v.gst) });
      setRows((list) => list.map((r) => (r.id === row.id ? { ...r, ...saved } : r)));
      setEdits(({ [row.id]: _done, ...rest }) => rest);
      setNotice(`Saved ${row.brandName}.`);
    } catch (e) { setError(getErrorMessage(e)); } finally { setSavingId(null); }
  };

  const bulkHsn = bulk.hsn.trim();
  const bulkReady = selected.size > 0 && (bulkHsn !== '' || bulk.gst !== '') && (bulkHsn === '' || /^\d{4,8}$/.test(bulkHsn));
  const applyBulk = async () => {
    if (!bulkReady) return;
    const ids = [...selected];
    setBulkSaving(true); setError(''); setNotice('');
    try {
      const saved = await pharmacyApi.bulkUpdateMedicationTax(ids, { ...(bulkHsn ? { hsnCode: bulkHsn } : {}), ...(bulk.gst !== '' ? { gstRate: Number(bulk.gst) } : {}) });
      const byId = new Map(saved.map((s) => [s.id, s]));
      setRows((list) => list.map((r) => (byId.has(r.id) ? { ...r, ...byId.get(r.id)! } : r)));
      setEdits((current) => Object.fromEntries(Object.entries(current).filter(([id]) => !byId.has(Number(id)))));
      setSelected(new Set());
      setBulk({ hsn: '', gst: '' });
      setNotice(`Updated ${saved.length} medicine${saved.length === 1 ? '' : 's'}${bulkHsn ? ` · HSN ${bulkHsn}` : ''}${bulk.gst !== '' ? ` · GST ${bulk.gst}%` : ''}.`);
    } catch (e) { setError(getErrorMessage(e)); } finally { setBulkSaving(false); }
  };

  return <Modal open title="Medicine HSN & GST" onClose={onClose} footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
    <p className="pharmacy-tax__hint">The MRP you sell at already includes GST. These values only decide how the bill splits it, e.g. ₹100 at 5% prints as ₹95.24 + ₹4.76 GST. Most medicines are 5%; some life-saving drugs are 0%.</p>
    <div className="pharmacy-tax__filters">
      <label>Medicine <input aria-label="Search medicine" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name or code" /></label>
      <label><input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} /> Only missing HSN / GST</label>
    </div>
    <div className={`pharmacy-tax__bulk${selected.size ? ' is-active' : ''}`}>
      <strong>{selected.size ? `${selected.size} selected` : 'Tick medicines to update them together'}</strong>
      <input aria-label="HSN for selected medicines" value={bulk.hsn} maxLength={8} onChange={(e) => setBulk({ ...bulk, hsn: e.target.value.replace(/[^0-9]/g, '') })} placeholder="HSN (leave blank to keep)" disabled={!selected.size} />
      <select aria-label="GST for selected medicines" value={bulk.gst} onChange={(e) => setBulk({ ...bulk, gst: e.target.value })} disabled={!selected.size}><option value="">GST: keep as is</option>{GST_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
      <Button size="sm" disabled={!bulkReady} loading={bulkSaving} onClick={() => void applyBulk()}>Apply to {selected.size || ''} selected</Button>
      {selected.size ? <button type="button" className="pharmacy-tax__clear" onClick={() => setSelected(new Set())}>Clear</button> : null}
    </div>
    {error ? <Alert tone="error">{error}</Alert> : null}
    {notice ? <Alert tone="success">{notice}</Alert> : null}
    <div className="pharmacy-tax__table"><table>
      <thead><tr><th className="pharmacy-tax__check"><input type="checkbox" aria-label="Select all shown medicines" title="Select all shown" checked={allShownSelected} onChange={toggleAllShown} disabled={!shown.length} /></th><th>Medicine</th><th>HSN code</th><th>GST %</th><th /></tr></thead>
      <tbody>{shown.map((row) => { const v = valueOf(row); const changed = Boolean(edits[row.id]); return <tr key={row.id} className={selected.has(row.id) ? 'is-selected' : ''}>
        <td className="pharmacy-tax__check"><input type="checkbox" aria-label={`Select ${row.brandName}`} checked={selected.has(row.id)} onChange={() => toggle(row.id)} /></td>
        <td><strong>{row.brandName}</strong><br /><small>{row.genericName} · {row.medicineCode}</small></td>
        <td><input aria-label={`HSN for ${row.brandName}`} value={v.hsn} maxLength={12} onChange={(e) => setEdits({ ...edits, [row.id]: { ...v, hsn: e.target.value.replace(/[^0-9]/g, '') } })} placeholder="e.g. 30049099" /></td>
        <td><select aria-label={`GST for ${row.brandName}`} value={v.gst} onChange={(e) => setEdits({ ...edits, [row.id]: { ...v, gst: e.target.value } })}><option value="">Not set</option>{GST_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></td>
        <td><Button size="sm" disabled={!changed} loading={savingId === row.id} onClick={() => void save(row)}>Save</Button></td>
      </tr>; })}
      {shown.length === 0 ? <tr><td colSpan={5}>No medicines found.</td></tr> : null}</tbody>
    </table></div>
  </Modal>;
}
