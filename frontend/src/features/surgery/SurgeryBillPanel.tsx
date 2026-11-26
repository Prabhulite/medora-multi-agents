import { CaseBillPanel, type BillHead } from '../billing/CaseBillPanel';
import type { SurgeryCase } from './surgery.api';

const HEADS: Array<{ value: BillHead; label: string }> = [
  { value: 'surgeon', label: 'Surgeon fee' }, { value: 'anaesthetist', label: 'Anaesthetist fee' }, { value: 'assistant', label: 'Assistant surgeon / duty doctor' }, { value: 'theatre', label: 'Theatre charges' },
  { value: 'theatre_gases', label: 'Theatre gases' }, { value: 'consumables', label: 'Consumables / implants' }, { value: 'procedures', label: 'Procedure' }, { value: 'services', label: 'Other' },
];

/** Bill for a completed surgery: inpatient bill if admitted, otherwise a bill paid and printed now. */
export function SurgeryBillPanel({ surgery, onClose, onDone }: { surgery: SurgeryCase; onClose: () => void; onDone: (message: string) => void }) {
  const name = [surgery.patient.firstName, surgery.patient.middleName, surgery.patient.lastName].filter(Boolean).join(' ');
  return <CaseBillPanel
    title={`Surgery bill · ${surgery.caseNumber}`}
    caseNumber={surgery.caseNumber}
    patient={{ id: surgery.patientId, mrdNumber: surgery.patient.mrdNumber, name }}
    subtitle={`${surgery.procedure} · Surgeon ${surgery.surgeon?.name ?? ''}`}
    billKind="Surgery bill"
    heads={HEADS}
    initialLines={[
      { head: 'surgeon', description: surgery.procedure, doctorId: surgery.surgeonId },
      { head: 'anaesthetist', description: 'Anaesthetist fee' },
      { head: 'assistant', description: 'Assistant surgeon fee' },
      { head: 'theatre', description: 'Theatre charges' },
      { head: 'consumables', description: 'OT consumables' },
    ]}
    onClose={onClose}
    onDone={onDone}
  />;
}
