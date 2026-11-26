import { CaseBillPanel, type BillHead } from '../billing/CaseBillPanel';
import type { EmergencyCase } from './emergency.api';

const HEADS: Array<{ value: BillHead; label: string }> = [
  { value: 'consultation', label: 'Emergency consultation' }, { value: 'equipment', label: 'Oxygen / equipment' }, { value: 'casualty', label: 'Casualty procedure' },
  { value: 'nursing', label: 'Nursing / observation' }, { value: 'consumables', label: 'Consumables' }, { value: 'procedures', label: 'Procedure' }, { value: 'services', label: 'Other' },
];

/**
 * Bill for an emergency visit (consultation, oxygen by the hour, procedures, observation…). If the patient was admitted
 * from the ER the lines go on the inpatient bill; if they went home, a bill is paid and printed now.
 */
export function EmergencyBillPanel({ emergency, onClose, onDone }: { emergency: EmergencyCase; onClose: () => void; onDone: (message: string) => void }) {
  const name = [emergency.patient.firstName, emergency.patient.middleName, emergency.patient.lastName].filter(Boolean).join(' ');
  return <CaseBillPanel
    title={`Emergency bill · ${emergency.caseNumber}`}
    caseNumber={emergency.caseNumber}
    patient={{ id: emergency.patientId, mrdNumber: emergency.patient.mrdNumber, name }}
    subtitle={emergency.chiefComplaint}
    billKind="Emergency bill"
    heads={HEADS}
    initialLines={[
      { head: 'consultation', description: 'Emergency consultation' },
      { head: 'equipment', description: 'Oxygen (per hour)', quantity: 1 },
      { head: 'casualty', description: 'Casualty procedure' },
      { head: 'nursing', description: 'Observation' },
    ]}
    onClose={onClose}
    onDone={onDone}
  />;
}
