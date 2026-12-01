import { useEffect, useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { api, getErrorMessage } from '../../lib/api';

type Row = { id: number; quantity: number; unitPrice: number; invoiceNumber: string | null; soldAt: string; resolvedAt: string | null; resolutionNote: string | null; medicineName: string; patientName: string; patientNumber: string; soldByName: string | null };
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

/**
 * Medicines given from the shelf while the system showed no stock. Pharmacy enters the missing stock
 * (Receive stock / Import from Excel), then marks each line done.
 */
export function SoldWithoutStockPanel({ canResolve, onClose }: { canResolve: boolean; onClose: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const load = () => api.get<{ data: Row[] }>('/pharmacy/unstocked-sales', { params: showDone ? { all: '1' } : {} }).then((r) => setRows(r.data.data)).catch((e) => setError(getErrorMessage(e, 'Unable to load')));
  useEffect(() => { void load(); }, [showDone]);
  const resolve = async (row: Row) => {
    setBusyId(row.id); setError('');
    try { await api.post(`/pharmacy/unstocked-sales/${row.id}/resolve`, { note: 'Stock corrected' }); await load(); }
    catch (e) { setError(getErrorMessage(e)); } finally { setBusyId(null); }
  };
  return <Modal open title="Sold without stock" onClose={onClose} footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
    <p style={{ marginTop: 0 }}>These were given from the shelf while Medora showed them out of stock. Enter the missing stock (Receive stock or Import from Excel), then mark each one done.</p>
    <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', marginBottom: 8 }}><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Show done ones too</label>
    {error ? <Alert tone="error">{error}</Alert> : null}
    {rows === null ? <p>Loading…</p> : rows.length === 0 ? <p>Nothing pending — stock matches what was sold.</p> : <table className="ui-table">
      <thead><tr><th>Medicine</th><th style={{ textAlign: 'right' }}>Qty</th><th style={{ textAlign: 'right' }}>Rate</th><th>Patient</th><th>Bill</th><th>Sold</th><th /></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.id}>
        <td><strong>{r.medicineName}</strong></td>
        <td style={{ textAlign: 'right' }}>{r.quantity}</td>
        <td style={{ textAlign: 'right' }}>{inr.format(r.unitPrice)}</td>
        <td>{r.patientName}<br /><small>{r.patientNumber}</small></td>
        <td>{r.invoiceNumber ?? '—'}</td>
        <td>{new Date(r.soldAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}{r.soldByName ? <><br /><small>{r.soldByName}</small></> : null}</td>
        <td>{r.resolvedAt ? <small>Done</small> : canResolve ? <Button size="sm" loading={busyId === r.id} onClick={() => void resolve(r)}>Stock corrected</Button> : null}</td>
      </tr>)}</tbody>
    </table>}
  </Modal>;
}
