import { AppDataSource } from '../../../config/data-source.js';
import { ClinicalEncounter, Medication, Patient, PatientAuditLog, Prescription } from '../../../database/entities/index.js';
import { NotFoundError, ValidationError } from '../../../shared/errors/AppError.js';
import { assertNoRecordedAllergy } from '../../clinical/services/allergy-check.js';
import { drugSafetyService, overrideSummary } from '../../clinical/services/drug-safety.service.js';
import type { CreatePrescriptionInput } from '../validators/prescription.validators.js';

export const prescriptionService = {
  listMedications() { return AppDataSource.getRepository(Medication).find({ where: { isActive: true }, order: { brandName: 'ASC' } }); },
  async pendingDispense() {
    const rows = await AppDataSource.query(`
      SELECT rx.id, rx.patient_id AS patientId, rx.medicine_name AS medicineName, rx.medication_id AS medicationId,
        rx.dosage, rx.frequency, rx.duration_days AS durationDays, rx.instructions,
        op.rx_number AS rxNumber, d.name AS doctorName,
        COALESCE(stock.available, 0) AS inStock, stock.price AS unitPrice,
        rx.quantity_prescribed AS quantityPrescribed, rx.created_at AS createdAt,
        p.mrd_number AS patientNumber, TRIM(CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name)) AS patientName,
        COALESCE(issued.dispensed, 0) + COALESCE(shelf.sold, 0) AS dispensedQuantity,
        (SELECT lb.selling_price FROM inventory_batches lb WHERE lb.medication_id = rx.medication_id ORDER BY lb.id DESC LIMIT 1) AS lastPrice,
        (SELECT ad.admission_number FROM admissions ad WHERE ad.patient_id = rx.patient_id AND ad.status IN ('admitted', 'transferred') ORDER BY ad.id DESC LIMIT 1) AS admissionNumber
      FROM prescriptions rx
      JOIN patients p ON p.id = rx.patient_id AND p.is_active = 1 AND p.merged_into_patient_id IS NULL
      LEFT JOIN (
        SELECT prescription_id, SUM(-quantity) AS dispensed FROM stock_transactions
        WHERE type = 'dispense' AND prescription_id IS NOT NULL GROUP BY prescription_id
      ) issued ON issued.prescription_id = rx.id
      LEFT JOIN (
        SELECT prescription_id, SUM(quantity) AS sold FROM pharmacy_unstocked_sales GROUP BY prescription_id
      ) shelf ON shelf.prescription_id = rx.id
      LEFT JOIN op_prescriptions op ON op.id = rx.op_prescription_id
      LEFT JOIN doctor_master d ON d.id = op.doctor_id
      LEFT JOIN (
        SELECT b.medication_id, SUM(b.quantity) AS available,
          CAST(SUBSTRING_INDEX(GROUP_CONCAT(b.selling_price ORDER BY b.expiry_date, b.id), ',', 1) AS DECIMAL(12,2)) AS price
        FROM inventory_batches b
        WHERE b.is_active = 1 AND b.is_quarantined = 0 AND b.quantity > 0 AND b.expiry_date >= CURRENT_DATE()
        GROUP BY b.medication_id
      ) stock ON stock.medication_id = rx.medication_id
      WHERE rx.status = 'active' AND rx.medication_id IS NOT NULL AND rx.quantity_prescribed IS NOT NULL
        AND rx.quantity_prescribed > COALESCE(issued.dispensed, 0) + COALESCE(shelf.sold, 0)
      ORDER BY rx.created_at DESC, rx.id DESC LIMIT 100
    `) as Array<{ id: number; patientId: number; medicineName: string; medicationId: number; dosage: string | null; frequency: string | null; durationDays: number | null; instructions: string | null; rxNumber: string | null; doctorName: string | null; inStock: string | number; unitPrice: string | null; quantityPrescribed: number; createdAt: Date; patientNumber: string; patientName: string; dispensedQuantity: string; lastPrice: string | null; admissionNumber: string | null }>;
    return rows.map((row) => ({ ...row, inStock: Number(row.inStock), unitPrice: row.unitPrice == null ? null : Number(row.unitPrice), lastPrice: row.lastPrice == null ? null : Number(row.lastPrice), remainingQuantity: Number(row.quantityPrescribed) - Number(row.dispensedQuantity) }));
  },
  /** Medicines billed from the shelf while the system showed no stock: pharmacy corrects the stock, then marks them done. */
  async unstockedSales(includeResolved = false) {
    const rows = await AppDataSource.query(
      `SELECT s.id, s.quantity, s.unit_price AS unitPrice, s.invoice_number AS invoiceNumber, s.created_at AS soldAt, s.resolved_at AS resolvedAt, s.resolution_note AS resolutionNote,
         m.id AS medicationId, m.brand_name AS medicineName, TRIM(CONCAT_WS(' ', p.first_name, p.last_name)) AS patientName, p.mrd_number AS patientNumber, u.full_name AS soldByName
       FROM pharmacy_unstocked_sales s JOIN medications m ON m.id = s.medication_id JOIN patients p ON p.id = s.patient_id LEFT JOIN users u ON u.id = s.created_by_id
       ${includeResolved ? '' : 'WHERE s.resolved_at IS NULL'} ORDER BY s.id DESC LIMIT 300`);
    return rows.map((r: Record<string, unknown>) => ({ ...r, id: Number(r.id), quantity: Number(r.quantity), unitPrice: Number(r.unitPrice), medicationId: Number(r.medicationId) }));
  },
  async resolveUnstockedSale(id: number, note: string | null, userId: number | null) {
    const result = await AppDataSource.query('UPDATE pharmacy_unstocked_sales SET resolved_at = CURRENT_TIMESTAMP(6), resolved_by_id = ?, resolution_note = ? WHERE id = ? AND resolved_at IS NULL', [userId, note, id]);
    if (!result.affectedRows) throw new NotFoundError('Already marked done, or not found');
    return { id };
  },
  /** Medicines doctors prescribed by typing a name the catalog doesn't have (patients bought them outside). */
  async notInCatalog() {
    const rows = await AppDataSource.query(`
      SELECT LOWER(TRIM(rx.medicine_name)) AS nameKey, MIN(rx.medicine_name) AS medicineName,
        COUNT(*) AS timesPrescribed, COUNT(DISTINCT rx.patient_id) AS patients,
        GROUP_CONCAT(DISTINCT d.name ORDER BY d.name SEPARATOR ', ') AS doctors,
        MIN(rx.created_at) AS firstPrescribedAt, MAX(rx.created_at) AS lastPrescribedAt
      FROM prescriptions rx
      LEFT JOIN op_prescriptions op ON op.id = rx.op_prescription_id
      LEFT JOIN doctor_master d ON d.id = op.doctor_id
      WHERE rx.medication_id IS NULL AND rx.op_prescription_id IS NOT NULL
      GROUP BY LOWER(TRIM(rx.medicine_name))
      ORDER BY timesPrescribed DESC, lastPrescribedAt DESC
      LIMIT 300
    `) as Array<{ nameKey: string; medicineName: string; timesPrescribed: string | number; patients: string | number; doctors: string | null; firstPrescribedAt: Date; lastPrescribedAt: Date }>;
    return rows.map((row) => ({ ...row, timesPrescribed: Number(row.timesPrescribed), patients: Number(row.patients) }));
  },
  async listByPatient(patientId: number) {
    const patient = await AppDataSource.getRepository(Patient).findOne({ where: { id: patientId } });
    if (!patient) throw new NotFoundError('Patient not found');
    const { entities, raw } = await AppDataSource.getRepository(Prescription)
      .createQueryBuilder('rx')
      .leftJoinAndSelect('rx.medication', 'medication')
      .leftJoinAndSelect('rx.encounter', 'encounter')
      .leftJoin('rx.createdBy', 'author')
      .leftJoin('encounter.doctor', 'doctor')
      .leftJoin('doctor_master', 'authorDoctor', 'authorDoctor.account_user_id = rx.created_by_id')
      .addSelect('author.full_name', 'authorName')
      .addSelect('doctor.name', 'doctorName')
      .addSelect('doctor.medical_registration_number', 'doctorRegistration')
      .addSelect('authorDoctor.name', 'authorDoctorName')
      .addSelect('authorDoctor.medical_registration_number', 'authorDoctorRegistration')
      .where('rx.patient_id = :patientId', { patientId })
      .orderBy('rx.created_at', 'DESC')
      .getRawAndEntities<{ rx_id: number; authorName: string | null; doctorName: string | null; doctorRegistration: string | null; authorDoctorName: string | null; authorDoctorRegistration: string | null }>();
    const details = new Map(raw.map((row) => [row.rx_id, row]));
    return entities.map((prescription) => {
      const row = details.get(prescription.id);
      return {
        ...prescription,
        prescriberName: row?.authorDoctorName ?? row?.doctorName ?? row?.authorName ?? null,
        prescriberRegistration: row?.authorDoctorRegistration ?? row?.doctorRegistration ?? null,
      };
    });
  },
  async create(input: CreatePrescriptionInput, userId: number | null) {
    return AppDataSource.transaction(async (manager) => {
      const patient = await manager.getRepository(Patient).createQueryBuilder('patient')
        .setLock('pessimistic_write')
        .where('patient.id = :id', { id: input.patientId })
        .getOne();
      if (!patient || !patient.isActive || patient.mergedIntoPatientId) throw new NotFoundError('Active patient not found');
      if (input.encounterId) {
        const encounter = await manager.getRepository(ClinicalEncounter).findOne({ where: { id: input.encounterId, patientId: input.patientId } });
        if (!encounter) throw new ValidationError('Encounter does not belong to this patient');
      }
      let medication: Medication | null = null;
      if (input.medicationId) {
        medication = await manager.getRepository(Medication).findOne({ where: { id: input.medicationId, isActive: true } });
        if (!medication) throw new ValidationError('Medication is invalid or inactive');
      }
      await assertNoRecordedAllergy(manager, input.patientId, [input.medicineName, medication?.brandName, medication?.genericName]);
      // Interactions with the patient's current medicines, dose limits and age cautions; serious ones need a reason.
      const { safetyOverrideReason, ...fields } = input;
      const safety = await drugSafetyService.assertReviewed(manager, input.patientId, [{ medicationId: input.medicationId ?? null, medicineName: input.medicineName, dosage: input.dosage ?? null, frequency: input.frequency ?? null }], safetyOverrideReason);
      const override = overrideSummary(safety, safetyOverrideReason);
      const prescription = await manager.getRepository(Prescription).save(manager.getRepository(Prescription).create({
        ...fields, createdById: userId, dosage: input.dosage ?? null, frequency: input.frequency ?? null,
        durationDays: input.durationDays ?? null, quantityPrescribed: input.quantityPrescribed ?? null, instructions: input.instructions ?? null,
      }));
      await manager.getRepository(PatientAuditLog).save({ patientId: input.patientId, action: 'prescription_created', changedById: userId, changeSummary: `Prescription created: #${prescription.id}`, beforeData: null, afterData: JSON.stringify({ prescriptionId: prescription.id, encounterId: prescription.encounterId, medicationId: prescription.medicationId, quantityPrescribed: prescription.quantityPrescribed, ...(override ? { safetyOverride: override } : {}) }) });
      if (override) await manager.getRepository(PatientAuditLog).save({ patientId: input.patientId, action: 'drug_safety_override', changedById: userId, changeSummary: `Safety alerts overridden for prescription #${prescription.id}: ${override.alerts.join('; ')}`.slice(0, 500), beforeData: null, afterData: JSON.stringify({ prescriptionId: prescription.id, ...override }) });
      return prescription;
    });
  },
};
