import type { EntityManager } from 'typeorm';
import { InpatientCharge } from '../../database/entities/InpatientCharge.js';
import { cents, fromCents } from './inpatient-billing.shared.js';

/** Headings printed on the inpatient bill, in print order (as hospitals such as large chains show them). */
export const BILL_HEADS = [
  ['package', 'Treatment package'],
  ['consultation', 'Consultation'],
  ['casualty', 'Casualty procedures'],
  ['admission', 'Admission fees'],
  ['bed', 'Bed charges'],
  ['nursing', 'Nursing charges'],
  ['housekeeping', 'Housekeeping'],
  ['laboratory', 'Laboratory investigations'],
  ['radiology', 'Radiology / imaging'],
  ['pharmacy', 'Pharmacy charges'],
  ['consumables', 'Consumables'],
  ['transfusion', 'Transfusion medicine'],
  ['theatre', 'Theatre charges'],
  ['theatre_gases', 'Theatre gases'],
  ['surgeon', 'Surgeon fees'],
  ['anaesthetist', 'Anaesthetist fees'],
  ['assistant', 'Assistant surgeon / duty doctor fees'],
  ['procedures', 'Procedures'],
  ['equipment', 'Equipment / ICU'],
  ['services', 'Other services'],
] as const;

export type BillHead = (typeof BILL_HEADS)[number][0];
export const BILL_HEAD_KEYS = BILL_HEADS.map(([key]) => key) as [BillHead, ...BillHead[]];
export const BILL_HEAD_LABEL: Record<string, string> = Object.fromEntries(BILL_HEADS);

const squash = (text: string) => text.toLowerCase().replace(/[^a-z]/g, '');
const BY_TEXT = new Map<string, BillHead>(BILL_HEADS.flatMap(([key, label]) => [[squash(key), key], [squash(label), key]] as Array<[string, BillHead]>));
const WORDS: Array<[RegExp, BillHead]> = [
  [/consult|doctor visit|physician/i, 'consultation'], [/casualty|emergency/i, 'casualty'], [/admission/i, 'admission'],
  [/\bbed\b|room rent|room charge/i, 'bed'], [/nurs/i, 'nursing'], [/lab|pathology|blood test/i, 'laboratory'],
  [/x-?ray|scan|imaging|radiolog|ultra|usg|\bct\b|mri|ecg|echo/i, 'radiology'], [/pharma|medicine|drug/i, 'pharmacy'],
  [/consumable|disposable|dressing|syringe/i, 'consumables'], [/transfusion|blood bag|blood unit/i, 'transfusion'],
  [/gas|oxygen|nitrous/i, 'theatre_gases'], [/anaes|anes/i, 'anaesthetist'], [/surgeon|surgery fee/i, 'surgeon'],
  [/theatre|\bot\b|operation/i, 'theatre'], [/icu|ventilat|monitor|equipment/i, 'equipment'], [/procedure/i, 'procedures'],
];

/** Turns a price-list category or free text into a bill heading. */
export function headFromText(text: string | null | undefined): BillHead | null {
  if (!text) return null;
  const exact = BY_TEXT.get(squash(text));
  if (exact) return exact;
  return WORDS.find(([pattern]) => pattern.test(text))?.[1] ?? null;
}

/** Heading of a bill line: the saved one, else guessed from the old category and description (for lines made before headings existed). */
export function headOfLine(line: { billHead?: string | null; category: string; description?: string | null }): BillHead {
  if (line.billHead && BILL_HEAD_LABEL[line.billHead]) return line.billHead as BillHead;
  if (line.category === 'room') return 'bed';
  if (line.category === 'pharmacy') return 'pharmacy';
  if (line.category === 'professional') return headFromText(line.description) === 'surgeon' || headFromText(line.description) === 'anaesthetist' ? headFromText(line.description)! : 'consultation';
  return headFromText(line.description) ?? 'services';
}

/** Totals per heading, in print order, leaving out headings with nothing billed. */
export function totalsByHead(lines: Array<{ head: BillHead; status: string; amount: number }>) {
  return BILL_HEADS.map(([head, label]) => {
    const active = lines.filter((l) => l.head === head && l.status === 'active');
    return { head, label, lines: active.length, amount: Number(fromCents(active.reduce((s, l) => s + cents(l.amount), 0))) };
  }).filter((h) => h.lines > 0);
}

/**
 * Adds a lab test / scan ordered for an admitted patient to that admission's bill. Skips quietly when the patient is not admitted
 * or the bill is already final (the department then bills it separately). The key lets a cancelled order take its charge off again.
 */
export async function postOrderToInpatientBill(manager: EntityManager, input: { patientId: number; head: BillHead; description: string; amount: number; key: string; doctorId?: number | null; userId: number | null; gstRate?: string | null }) {
  const [admission] = await manager.query("SELECT id FROM admissions WHERE patient_id = ? AND status IN ('admitted', 'transferred') ORDER BY id DESC LIMIT 1", [input.patientId]);
  if (!admission || !(input.amount > 0)) return false;
  await manager.query("INSERT IGNORE INTO inpatient_billing_accounts (admission_id, patient_id, status) VALUES (?, ?, 'open')", [admission.id, input.patientId]);
  const [account] = await manager.query('SELECT id, status FROM inpatient_billing_accounts WHERE admission_id = ? FOR UPDATE', [admission.id]);
  if (!account || account.status !== 'open') return false;
  const repo = manager.getRepository(InpatientCharge);
  if (await repo.exist({ where: { accrualKey: input.key } })) return false;
  const [clock] = await manager.query("SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS today");
  await repo.save(repo.create({
    accountId: Number(account.id), admissionId: Number(admission.id), category: 'service', billHead: input.head, chargeDate: clock.today,
    description: input.description.slice(0, 255), chargeMasterId: null, doctorId: input.doctorId ?? null, wardId: null, bedId: null, allocationId: null,
    quantity: '1.00', unitPrice: input.amount.toFixed(2), amount: input.amount.toFixed(2), gstRate: input.gstRate && Number(input.gstRate) > 0 ? input.gstRate : null, status: 'active', accrualKey: input.key, createdByUserId: input.userId,
  }));
  return true;
}

/** Takes an order's charge off the inpatient bill when the order is cancelled (only while the bill is still open). */
export async function cancelOrderOnInpatientBill(manager: EntityManager, key: string, reason: string, userId: number | null) {
  const repo = manager.getRepository(InpatientCharge);
  const charge = await repo.findOne({ where: { accrualKey: key, status: 'active' } });
  if (!charge) return false;
  const [account] = await manager.query('SELECT status FROM inpatient_billing_accounts WHERE id = ? FOR UPDATE', [charge.accountId]);
  if (!account || account.status !== 'open') return false;
  charge.status = 'cancelled'; charge.cancelReason = `Order cancelled: ${reason}`.slice(0, 500); charge.cancelledByUserId = userId; charge.cancelledAt = new Date();
  await repo.save(charge);
  return true;
}
