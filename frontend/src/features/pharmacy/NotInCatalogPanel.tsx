import { useEffect, useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { getErrorMessage } from '../../lib/api';
import { pharmacyApi, type NotInCatalogRow } from './pharmacy.api';

const when = (value: string) => new Date(value).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

/** Medicines doctors had to prescribe "as typed" because the catalog doesn't have them — candidates to start stocking. */
export function NotInCatalogPanel({ onClose }: { onClose: () => void }) {
  const [rows, setRows] = useState<NotInCatalogRow[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { pharmacyApi.notInCatalog().then(setRows).catch((e) => setError(getErrorMessage(e, 'Unable to load the report'))); }, []);
  return <Modal open title="Prescribed but not in catalog" onClose={onClose} footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
    <p style={{ marginTop: 0 }}>Medicines doctors wrote by name because our catalog doesn't have them. Patients bought these outside — consider adding the frequent ones to the catalog (Import from Excel).</p>
    {error ? <Alert tone="error">{error}</Alert> : null}
    {rows === null && !error ? <p>Loading…</p> : null}
    {rows && !rows.length ? <p>Nothing yet — every prescribed medicine was in the catalog.</p> : null}
    {rows && rows.length ? <table className="ui-table">
      <thead><tr><th>Medicine (as typed)</th><th style={{ textAlign: 'right' }}>Times</th><th style={{ textAlign: 'right' }}>Patients</th><th>Doctors</th><th>Last prescribed</th></tr></thead>
      <tbody>{rows.map((row) => <tr key={row.nameKey}>
        <td><strong>{row.medicineName}</strong></td>
        <td style={{ textAlign: 'right' }}>{row.timesPrescribed}</td>
        <td style={{ textAlign: 'right' }}>{row.patients}</td>
        <td>{row.doctors || '—'}</td>
        <td>{when(row.lastPrescribedAt)}</td>
      </tr>)}</tbody>
    </table> : null}
  </Modal>;
}
