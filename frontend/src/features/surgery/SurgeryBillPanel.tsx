import { useEffect, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { getErrorMessage } from '../../lib/api';
import { hasAnyPermission } from '../../lib/permissions';
import { useAuth } from '../auth/AuthContext';
import { CaseBillPanel, type BillHead, type CaseBillLine } from '../billing/CaseBillPanel';
import { matchProcedure, proceduresApi, type SurgeryProcedure } from './procedures.api';
import type { SurgeryCase } from './surgery.api';

const HEADS: Array<{ value: BillHead; label: string }> = [
  { value: 'surgeon', label: 'Surgeon fee' }, { value: 'anaesthetist', label: 'Anaesthetist fee' }, { value: 'assistant', label: 'Assistant surgeon / duty doctor' }, { value: 'theatre', label: 'Theatre charges' },
  { value: 'theatre_gases', label: 'Theatre gases' }, { value: 'consumables', label: 'Consumables / implants' }, { value: 'procedures', label: 'Procedure' }, { value: 'services', label: 'Other' },
];
/** The five charges of an operation on the price list, and the bill line each fills. */
const RATE_LINES: Array<[keyof SurgeryProcedure, BillHead]> = [['surgeonFee', 'surgeon'], ['anaesthetistFee', 'anaesthetist'], ['assistantFee', 'assistant'], ['theatreCharge', 'theatre'], ['consumablesCharge', 'consumables']];
const rateText = (v: number | undefined) => (v && v > 0 ? String(v) : undefined);

function linesFor(surgery: SurgeryCase, op: SurgeryProcedure | null): CaseBillLine[] {
  return [
    { head: 'surgeon', description: surgery.procedure, doctorId: surgery.surgeonId, rate: rateText(op?.surgeonFee) },
    { head: 'anaesthetist', description: 'Anaesthetist fee', rate: rateText(op?.anaesthetistFee) },
    { head: 'assistant', description: 'Assistant surgeon fee', rate: rateText(op?.assistantFee) },
    { head: 'theatre', description: 'Theatre charges', rate: rateText(op?.theatreCharge) },
    { head: 'consumables', description: 'OT consumables', rate: rateText(op?.consumablesCharge) },
  ];
}

/**
 * Bill for a completed surgery: inpatient bill if admitted, otherwise a bill paid and printed now. The five lines are
 * filled from the operation's price (Price List → Surgeries) when the operation is on it; another operation's rates
 * can be picked, and the rates typed here can be saved to the price list for next time.
 */
export function SurgeryBillPanel({ surgery, onClose, onDone }: { surgery: SurgeryCase; onClose: () => void; onDone: (message: string) => void }) {
  const { user } = useAuth();
  const canSave = hasAnyPermission(user, ['surgery.update', 'services.update']);
  const name = [surgery.patient.firstName, surgery.patient.middleName, surgery.patient.lastName].filter(Boolean).join(' ');
  const [ops, setOps] = useState<SurgeryProcedure[] | null>(null);
  const [message, setMessage] = useState('');
  useEffect(() => { proceduresApi.list().then(setOps).catch(() => setOps([])); }, []);
  if (ops === null) return null;
  const matched = matchProcedure(ops, surgery.procedure);

  return <CaseBillPanel
    title={`Surgery bill · ${surgery.caseNumber}`}
    caseNumber={surgery.caseNumber}
    patient={{ id: surgery.patientId, mrdNumber: surgery.patient.mrdNumber, name }}
    subtitle={`${surgery.procedure} · Surgeon ${surgery.surgeon?.name ?? ''}`}
    billKind="Surgery bill"
    heads={HEADS}
    initialLines={linesFor(surgery, matched)}
    onClose={onClose}
    onDone={onDone}
    extra={(lines, replace) => {
      const rateOf = (head: BillHead) => Number(lines.find((l) => l.head === head)?.rate) || 0;
      const saveRates = async () => {
        const rates = Object.fromEntries(RATE_LINES.map(([k, head]) => [k, Math.round(rateOf(head) * 100) / 100]));
        try {
          const existing = matchProcedure(ops, surgery.procedure);
          const saved = existing ? await proceduresApi.update(existing.id, rates) : await proceduresApi.create({ name: surgery.procedure, ...rates });
          setOps((list) => [...(list ?? []).filter((o) => o.id !== saved.id), saved]);
          setMessage(`Saved to the price list: ${saved.name}. Next time these rates fill in by themselves.`);
        } catch (e) { setMessage(getErrorMessage(e, 'Unable to save the rates')); }
      };
      return <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, margin: '4px 0 10px' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>Operation rates
          <select defaultValue={matched ? String(matched.id) : ''} aria-label="Fill rates from an operation" style={{ height: 36, borderRadius: 8, border: '1px solid #cfdad4', padding: '0 8px', minWidth: 260 }}
            onChange={(e) => { const op = ops.find((o) => o.id === Number(e.target.value)) ?? null; replace(linesFor(surgery, op)); setMessage(op ? `Rates filled from ${op.name}. Change any rate if needed.` : ''); }}>
            <option value="">{ops.length ? '— choose an operation —' : 'No operations on the price list yet'}</option>
            {ops.map((o) => <option key={o.id} value={o.id}>{o.name} · ₹{o.total.toLocaleString('en-IN')}</option>)}
          </select>
        </label>
        {canSave ? <Button size="sm" variant="secondary" onClick={() => void saveRates()} title="Save the five rates above as this operation's price">{matched ? 'Update price list' : 'Save these rates to price list'}</Button> : null}
        {message ? <small style={{ flexBasis: '100%', color: '#1f7a45' }}>{message}</small> : !matched ? <small style={{ flexBasis: '100%', color: '#5b6b63' }}>“{surgery.procedure}” is not on the price list yet: choose a similar operation, or type the rates and save them for next time.</small> : null}
      </div>;
    }}
  />;
}
