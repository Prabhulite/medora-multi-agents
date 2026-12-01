import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { getErrorMessage } from '../../lib/api';
import { hasPermission } from '../../lib/permissions';
import { useAuth } from '../auth/AuthContext';
import { inpatientApi, type Admission } from './inpatient-billing.api';
import { BillEditor } from './BillEditor';
import { RoomRatesCard } from './RoomRatesCard';
import './InpatientBilling.css';

/**
 * Inpatient billing, one patient at a time: pick the patient on the left, see and change their bill on the right
 * (add charge, record advance, add room rent, final bill). Room rates are a setting, behind a button.
 */
export function InpatientBillingPage() {
  const { user } = useAuth();
  const manage = hasPermission(user, 'inpatient_billing.manage');
  const [searchParams] = useSearchParams();
  const [admissions, setAdmissions] = useState<Admission[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [showDischarged, setShowDischarged] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [rates, setRates] = useState(false);
  const [error, setError] = useState('');

  const loadAdmissions = () => inpatientApi.admissions().then(setAdmissions).catch((e) => setError(getErrorMessage(e, 'Unable to load admissions'))).finally(() => setLoading(false));
  useEffect(() => {
    void loadAdmissions();
    // Opened from an admission's "Due" button: show that admission's bill straight away.
    const id = searchParams.get('admissionId');
    if (id && /^\d+$/.test(id)) setSelected(Number(id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // By default: patients in hospital and discharged ones whose final bill is not made yet.
  const list = useMemo(() => {
    const term = search.trim().toLowerCase();
    return admissions
      .filter((a) => showDischarged || a.status !== 'discharged' || (a.billingStatus !== 'finalized'))
      .filter((a) => !term || `${a.patientName} ${a.admissionNumber} ${a.mrdNumber} ${a.wardName} ${a.bedNumber}`.toLowerCase().includes(term));
  }, [admissions, search, showDischarged]);

  return <div className="ipb2">
    <header className="ipb2__head">
      <p>Pick a patient to see their bill, add charges, take an advance or make the final bill.</p>
      <div className="ipb2__head-actions"><Button variant="secondary" onClick={() => setRates(true)}>Room rates</Button></div>
    </header>
    {error ? <Alert tone="error">{error}</Alert> : null}

    <div className="ipb2__layout">
      <aside className="ipb2__patients">
        <input className="ipb2__search" type="search" placeholder="Search name, IP no, UHID, ward" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search patients" />
        <label className="ipb2__toggle"><input type="checkbox" checked={showDischarged} onChange={(e) => setShowDischarged(e.target.checked)} /> Show discharged (final bill made)</label>
        {loading ? <p className="ipb2__muted">Loading…</p> : list.length === 0 ? <p className="ipb2__muted">{admissions.length ? 'No patient matches.' : 'No admitted patients.'}</p> : <ul>
          {list.map((a) => <li key={a.id}>
            <button type="button" className={`ipb2__patient${selected === a.id ? ' is-selected' : ''}`} onClick={() => setSelected(a.id)}>
              <span className="ipb2__patient-name">{a.patientName}</span>
              <span className="ipb2__patient-meta">{a.admissionNumber} · {a.wardName}{a.bedNumber ? ` / ${a.bedNumber}` : ''}</span>
              <span className={`ipb2__pill ipb2__pill--${a.billingStatus === 'finalized' ? 'final' : a.status === 'discharged' ? 'pending' : 'running'}`}>{a.billingStatus === 'finalized' ? 'Final bill made' : a.status === 'discharged' ? 'Discharged · bill pending' : 'In hospital'}</span>
            </button>
          </li>)}
        </ul>}
      </aside>

      <main>
        {selected ? <BillEditor target={{ kind: 'ip', id: selected }} onChanged={() => void loadAdmissions()} onOpen={(t) => { if (t.kind === 'ip') setSelected(t.id); }} />
          : <div className="ipb2__bill"><div className="ipb2__empty"><strong>Choose a patient</strong><span>Their running bill shows here.</span></div></div>}
      </main>
    </div>

    {rates ? <Modal open title="Room rates (per day)" onClose={() => setRates(false)} footer={<Button variant="secondary" onClick={() => setRates(false)}>Close</Button>}><RoomRatesCard canManage={manage} /></Modal> : null}
  </div>;
}

export default InpatientBillingPage;
