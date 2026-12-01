import { useNavigate } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { BillEditor } from '../inpatient-billing/BillEditor';
import type { EmergencyCase } from './emergency.api';

/**
 * The emergency visit's running bill (consultation, oxygen by the hour, procedures, observation…). Every charge so far
 * is listed each time it is opened and can be corrected or removed. If the patient is admitted, the charges and any
 * advance move onto the inpatient bill by themselves; if they go home, "Final bill & payment" makes and prints the bill.
 */
export function EmergencyBillPanel({ emergency, onClose }: { emergency: EmergencyCase; onClose: () => void; onDone?: (message: string) => void }) {
  const navigate = useNavigate();
  const name = [emergency.patient.firstName, emergency.patient.middleName, emergency.patient.lastName].filter(Boolean).join(' ');
  return <Modal open size="lg" title={`Emergency bill · ${name} · ${emergency.caseNumber}`} onClose={onClose} footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
    <BillEditor target={{ kind: 'er', id: emergency.id }} onOpen={(t) => { onClose(); navigate(`/inpatient-billing?admissionId=${t.id}`); }} />
  </Modal>;
}
