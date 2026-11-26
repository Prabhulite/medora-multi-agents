import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PrintDocument, printThen } from '../../components/print/PrintDocument';
import { PatientSearchField } from '../../components/ui/PatientSearchField';
import { getErrorMessage } from '../../lib/api';
import { opConsultApi, type RecentRx, type RxDetail } from '../op-consult/opConsult.api';
import { PrescriptionSheet } from '../op-consult/PrescriptionSheet';
import './PrescriptionsPage.css';

const when = (value: string) => new Date(value).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Find a patient's prescriptions, or reprint one of the latest. The page title is already in the top bar. */
export function PrescriptionsPage() {
  const navigate = useNavigate();
  const [recent, setRecent] = useState<RecentRx[] | null>(null);
  const [error, setError] = useState('');
  const [printing, setPrinting] = useState<RxDetail | null>(null);
  useEffect(() => { void opConsultApi.recentRx().then(setRecent).catch((e) => { setRecent([]); setError(getErrorMessage(e, 'Unable to load recent prescriptions')); }); }, []);
  useEffect(() => {
    if (!printing) return;
    const timer = window.setTimeout(() => { printThen(() => { void opConsultApi.markPrinted(printing.id).catch(() => undefined); setPrinting(null); }); }, 150);
    return () => window.clearTimeout(timer);
  }, [printing]);
  const print = (id: number) => void opConsultApi.rx(id).then(setPrinting).catch((e) => setError(getErrorMessage(e, 'Unable to load prescription')));

  return <div className="rx-page">
    <div className="rx-page__search"><PatientSearchField label="Find patient" autoFocus onSelect={(patient) => navigate(`/patients/${patient.id}?tab=Rx`)} /></div>
    <section className="rx-page__recent">
      <h2>Recent prescriptions</h2>
      {error ? <p className="rx-page__error">{error}</p> : null}
      {recent === null ? <p className="rx-page__muted">Loading…</p> : recent.length === 0 ? <p className="rx-page__muted">No prescriptions yet.</p> : <table>
        <thead><tr><th>Prescription No</th><th>Date</th><th>Patient</th><th>Doctor</th><th>Diagnosis</th><th>Medicines</th><th /></tr></thead>
        <tbody>{recent.map((rx) => <tr key={rx.id} className={rx.status === 'cancelled' ? 'is-cancelled' : ''}>
          <td><strong>{rx.rxNumber}</strong>{rx.status === 'cancelled' ? <small> cancelled</small> : null}</td>
          <td>{when(rx.createdAt)}</td>
          <td><button type="button" className="rx-page__link" onClick={() => navigate(`/patients/${rx.patientId}?tab=Rx`)}>{rx.patientName}</button><small>UHID {rx.uhid}</small></td>
          <td>{rx.doctorName || '—'}</td>
          <td>{rx.diagnosis}</td>
          <td>{rx.medicineCount}</td>
          <td><button type="button" className="rx-page__link" onClick={() => print(rx.id)}>Print</button></td>
        </tr>)}</tbody>
      </table>}
    </section>
    {printing ? <PrintDocument><PrescriptionSheet rx={printing} /></PrintDocument> : null}
  </div>;
}
