import type { EntityManager } from 'typeorm';
import { Medication, Patient, PatientAllergy } from '../../../database/entities/index.js';
import { ConflictError, NotFoundError } from '../../../shared/errors/AppError.js';
import { allergyClash } from './allergy-check.js';
import { ingredientsOf, needsOverride, reviewPrescription, type SafetyAlert, type SafetyItem } from './drug-safety.js';

/** A medicine being prescribed: from the catalog, or typed (bought outside). */
export interface SafetyLineInput { medicationId?: number | null; medicineName?: string | null; dosage?: string | null; frequency?: string | null }

export interface SafetyReview {
  alerts: SafetyAlert[];
  /** A serious alert needs a written reason before saving. */
  overrideRequired: boolean;
  /** Medicines the patient is already on (other active prescriptions) that were checked too. */
  currentMedicines: string[];
  /** Medicines whose generic name is unknown (typed names), so only partly checked. */
  uncheckedMedicines: string[];
}

export const MIN_OVERRIDE_REASON = 10;

function ageOf(patient: Patient): number | null {
  if (patient.dateOfBirth) {
    const dob = new Date(`${patient.dateOfBirth}T00:00:00`);
    if (!Number.isNaN(dob.getTime())) {
      const now = new Date();
      let age = now.getFullYear() - dob.getFullYear();
      if (now.getMonth() < dob.getMonth() || (now.getMonth() === dob.getMonth() && now.getDate() < dob.getDate())) age -= 1;
      return Math.max(0, age);
    }
  }
  return patient.ageYears ?? null;
}

/** Active medicines from earlier prescriptions whose course is still running (or with no end date, from the last 30 days). */
async function currentMedicines(manager: EntityManager, patientId: number, excludeOpPrescriptionId?: number | null) {
  const rows: Array<{ id: number; medicine_name: string; generic_name: string | null; strength: string | null; form: string | null; dosage: string | null; frequency: string | null }> = await manager.query(
    `SELECT p.id, p.medicine_name, m.generic_name, m.strength, m.form, p.dosage, p.frequency
       FROM prescriptions p LEFT JOIN medications m ON m.id = p.medication_id
      WHERE p.patient_id = ? AND p.status = 'active'
        AND (? IS NULL OR p.op_prescription_id IS NULL OR p.op_prescription_id <> ?)
        AND (
          (p.duration_days IS NOT NULL AND DATE_ADD(DATE(p.created_at), INTERVAL p.duration_days DAY) >= CURDATE())
          OR (p.duration_days IS NULL AND p.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY))
        )
      ORDER BY p.id DESC LIMIT 60`,
    [patientId, excludeOpPrescriptionId ?? null, excludeOpPrescriptionId ?? null],
  );
  return rows;
}

export const drugSafetyService = {
  async review(manager: EntityManager, patientId: number, lines: SafetyLineInput[]): Promise<SafetyReview> {
    const patient = await manager.getRepository(Patient).findOne({ where: { id: patientId } });
    if (!patient) throw new NotFoundError('Patient not found');
    const ids = [...new Set(lines.map((l) => l.medicationId).filter((id): id is number => Boolean(id)))];
    const catalog = ids.length ? await manager.getRepository(Medication).createQueryBuilder('m').where('m.id IN (:...ids)', { ids }).getMany() : [];
    const byId = new Map(catalog.map((m) => [m.id, m]));

    const items: SafetyItem[] = lines.map((line, index) => {
      const medicine = line.medicationId ? byId.get(line.medicationId) : undefined;
      const label = medicine?.brandName ?? line.medicineName?.trim() ?? `Medicine ${index + 1}`;
      return {
        ref: `new:${index}`, label, text: medicine ? `${medicine.brandName} ${medicine.genericName}` : label,
        strength: medicine?.strength ?? null, form: medicine?.form ?? null, dosage: line.dosage ?? null, frequency: line.frequency ?? null,
      };
    });
    const current = await currentMedicines(manager, patientId);
    for (const row of current) {
      items.push({
        ref: `current:${row.id}`, label: `${row.medicine_name} (already taking)`, text: `${row.medicine_name} ${row.generic_name ?? ''}`,
        strength: row.strength, form: row.form, dosage: row.dosage, frequency: row.frequency, existing: true,
      });
    }

    const alerts = reviewPrescription(items, { ageYears: ageOf(patient), gender: patient.gender });

    // Recorded allergies (saving is blocked separately; shown here so the doctor sees it while choosing).
    const allergies = await manager.getRepository(PatientAllergy).find({ where: { patientId } });
    for (const item of items.filter((i) => !i.existing)) {
      for (const allergy of allergies) {
        const why = allergyClash(allergy.allergen, item.text);
        if (why) alerts.unshift({ severity: 'major', kind: 'allergy', title: `Allergy: ${allergy.allergen}`, advice: `Recorded allergy${allergy.reaction ? ` (${allergy.reaction})` : ''}: ${why}. Choose another medicine.`, medicines: [item.label], refs: [item.ref] });
      }
    }

    return {
      alerts,
      overrideRequired: needsOverride(alerts),
      currentMedicines: current.map((r) => r.medicine_name),
      uncheckedMedicines: items.filter((i) => !i.existing && !ingredientsOf(i.text).length).map((i) => i.label),
    };
  },

  /**
   * Run before saving: serious alerts (other than allergies, which are refused outright) need a reason of at least
   * 10 characters. Returns the review so the caller can record the override in the audit log.
   */
  async assertReviewed(manager: EntityManager, patientId: number, lines: SafetyLineInput[], overrideReason: string | null | undefined): Promise<SafetyReview> {
    const review = await this.review(manager, patientId, lines);
    if (review.overrideRequired && (overrideReason ?? '').trim().length < MIN_OVERRIDE_REASON) {
      throw new ConflictError('This prescription has serious safety alerts. Review them and give a reason to continue.', {
        reason: 'DRUG_SAFETY_REVIEW',
        alerts: review.alerts.filter((a) => a.severity === 'major' && a.kind !== 'allergy'),
      });
    }
    return review;
  },
};

/** Short text for the audit log when a doctor overrides serious alerts. */
export function overrideSummary(review: SafetyReview, reason: string | null | undefined) {
  if (!review.overrideRequired) return null;
  return { reason: (reason ?? '').trim(), alerts: review.alerts.filter((a) => a.severity === 'major' && a.kind !== 'allergy').map((a) => `${a.title}: ${a.medicines.join(' + ')}`) };
}
