import type { EntityManager } from 'typeorm';
import { AppDataSource } from '../../config/data-source.js';
import { Doctor, LaboratoryTest, Medication, OpPrescription, RadiologyModality, Patient, PatientAllergy, PatientAuditLog, PatientVisit, Prescription } from '../../database/entities/index.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import { assertNoRecordedAllergy } from '../clinical/services/allergy-check.js';
import { drugSafetyService, overrideSummary } from '../clinical/services/drug-safety.service.js';
import { hospitalLetterhead } from '../hospital-profile/services/letterhead.service.js';
import { closeOpVisit } from '../visits/services/op-checkout.js';
import { laboratoryService } from '../laboratory/services/laboratory.service.js';
import { radiologyService } from '../radiology/services/radiology.service.js';
import { nextSequenceNumber } from '../patients/services/number-sequence.service.js';
import type { CreateOpPrescriptionInput } from './op-prescriptions.validators.js';

const fullName = (p: Pick<Patient, 'title' | 'firstName' | 'middleName' | 'lastName'>) => [p.title, p.firstName, p.middleName, p.lastName].filter(Boolean).join(' ');
const num = (value: string | number | null | undefined) => (value === null || value === undefined ? null : Number(value));

async function dispensedCount(manager: EntityManager, opPrescriptionId: number) {
  const [row] = await manager.query(
    `SELECT COUNT(*) AS n FROM stock_transactions st JOIN prescriptions p ON p.id = st.prescription_id
     WHERE p.op_prescription_id = ? AND st.type = 'dispense'`, [opPrescriptionId]);
  return Number(row?.n ?? 0);
}

async function detail(manager: EntityManager, id: number) {
  const rx = await manager.getRepository(OpPrescription).findOne({ where: { id } });
  if (!rx) throw new NotFoundError('Prescription not found');
  const [patient, items, visit, doctor, allergies, author] = await Promise.all([
    manager.getRepository(Patient).findOne({ where: { id: rx.patientId }, relations: { contact: true, addresses: true } }),
    manager.getRepository(Prescription).find({ where: { opPrescriptionId: rx.id }, relations: { medication: true }, order: { id: 'ASC' } }),
    rx.visitId ? manager.getRepository(PatientVisit).findOne({ where: { id: rx.visitId }, relations: { department: true } }) : null,
    rx.doctorId ? manager.getRepository(Doctor).findOne({ where: { id: rx.doctorId }, relations: { department: true, specialization: true } }) : null,
    manager.getRepository(PatientAllergy).find({ where: { patientId: rx.patientId } }),
    rx.createdById ? manager.query('SELECT full_name AS fullName FROM users WHERE id = ?', [rx.createdById]) : [],
  ]);
  if (!patient) throw new NotFoundError('Patient not found');
  const address = patient.addresses?.[0];
  return {
    id: rx.id, rxNumber: rx.rxNumber, status: rx.status, createdAt: rx.createdAt, printCount: rx.printCount,
    chiefComplaint: rx.chiefComplaint, diagnosis: rx.diagnosis, examinationNotes: rx.examinationNotes,
    investigations: rx.investigations, advice: rx.advice, followUpDate: rx.followUpDate,
    writtenBy: (author as Array<{ fullName: string }>)[0]?.fullName ?? null,
    patient: {
      id: patient.id, uhid: patient.mrdNumber, name: fullName(patient), gender: patient.gender, ageYears: patient.ageYears,
      dateOfBirth: patient.dateOfBirth, mobile: patient.contact?.mobileNumber ?? null, bloodGroup: patient.bloodGroup,
      address: address ? [address.addressLine1, address.city].filter(Boolean).join(', ') : null,
      allergies: allergies.map((a) => ({ allergen: a.allergen, reaction: a.reaction, severity: a.severity })),
    },
    doctor: doctor ? {
      id: doctor.id, name: doctor.name, qualification: doctor.qualification, registrationNumber: doctor.medicalRegistrationNumber,
      department: doctor.department?.name ?? null, specialization: doctor.specialization?.name ?? null,
    } : null,
    visit: visit ? {
      id: visit.id, opNumber: visit.opNumber, visitNumber: visit.visitNumber, tokenNumber: visit.tokenNumber, visitAt: visit.visitAt,
      department: visit.department?.name ?? null,
      vitals: {
        bpSystolic: visit.bpSystolic, bpDiastolic: visit.bpDiastolic, pulseRate: visit.pulseRate, temperatureF: num(visit.temperatureF),
        spo2: visit.spo2, respiratoryRate: visit.respiratoryRate, weightKg: num(visit.weightKg), heightCm: num(visit.heightCm),
        bloodSugarMgDl: visit.bloodSugarMgDl,
      },
    } : null,
    items: items.map((item) => ({
      id: item.id, medicationId: item.medicationId, medicineName: item.medicineName,
      genericName: item.medication?.genericName ?? null, form: item.medication?.form ?? null, strength: item.medication?.strength ?? null,
      dosage: item.dosage, frequency: item.frequency, durationDays: item.durationDays, quantity: item.quantityPrescribed,
      route: item.route, instructions: item.instructions, status: item.status,
    })),
    hospital: await hospitalLetterhead(manager),
  };
}

export const opPrescriptionService = {
  /** Active lab tests and radiology modalities the doctor can order from the consultation. */
  async orderCatalog() {
    const [labTests, modalities] = await Promise.all([
      AppDataSource.getRepository(LaboratoryTest).find({ where: { isActive: true }, order: { category: 'ASC', testName: 'ASC' } }),
      AppDataSource.getRepository(RadiologyModality).find({ where: { isActive: true }, order: { modalityName: 'ASC' } }),
    ]);
    return {
      labTests: labTests.map((t) => ({ id: t.id, code: t.testCode, name: t.testName, category: t.category, price: Number(t.price) })),
      modalities: modalities.map((m) => ({ id: m.id, code: m.modalityCode, name: m.modalityName, category: m.category, price: Number(m.price) })),
    };
  },

  async create(input: CreateOpPrescriptionInput, userId: number | null) {
    const labTestIds = input.labTestIds ?? [];
    const studies = input.radiologyStudies ?? [];
    // Check the ordered tests before anything is saved, so a bad choice does not leave a half-saved consultation.
    if (labTestIds.length) {
      const found = await AppDataSource.getRepository(LaboratoryTest).createQueryBuilder('t').where('t.id IN (:...ids)', { ids: labTestIds }).andWhere('t.is_active = 1').getCount();
      if (found !== labTestIds.length) throw new ValidationError('A laboratory test is no longer available. Refresh and choose again.');
    }
    const modalityIds = [...new Set(studies.map((s) => s.modalityId))];
    if (modalityIds.length) {
      const found = await AppDataSource.getRepository(RadiologyModality).createQueryBuilder('m').where('m.id IN (:...ids)', { ids: modalityIds }).andWhere('m.is_active = 1').getCount();
      if (found !== modalityIds.length) throw new ValidationError('A radiology type is no longer available. Refresh and choose again.');
    }
    const rx = await this.createPrescription(input, userId);
    if (!labTestIds.length && !studies.length) return { ...rx, orders: { laboratory: [], radiology: [], failed: [] } };

    // Each test becomes an order for the same patient and doctor, so the lab / radiology can bill and report it.
    const notes = `Ordered by ${rx.doctor?.name ?? 'the doctor'} with prescription ${rx.rxNumber}. Diagnosis: ${input.diagnosis.trim()}`.slice(0, 5000);
    const orders = { laboratory: [] as string[], radiology: [] as string[], failed: [] as string[] };
    for (const testId of labTestIds) {
      try { const order = await laboratoryService.createOrder({ patientId: input.patientId, testId, doctorId: rx.doctor?.id ?? null, priority: input.orderPriority ?? 'routine', clinicalNotes: notes }, userId) as { orderNumber: string }; orders.laboratory.push(order.orderNumber); }
      catch { orders.failed.push(`Lab test #${testId}`); }
    }
    for (const study of studies) {
      try { const order = await radiologyService.createOrder({ patientId: input.patientId, modalityId: study.modalityId, studyName: study.studyName, doctorId: rx.doctor?.id ?? null, priority: input.orderPriority ?? 'routine', clinicalNotes: notes }, userId) as { orderNumber: string }; orders.radiology.push(order.orderNumber); }
      catch { orders.failed.push(study.studyName); }
    }
    return { ...rx, orders };
  },

  async createPrescription(input: CreateOpPrescriptionInput, userId: number | null) {
    return AppDataSource.transaction(async (manager) => {
      const patient = await manager.getRepository(Patient).createQueryBuilder('patient').setLock('pessimistic_write')
        .where('patient.id = :id', { id: input.patientId }).getOne();
      if (!patient || !patient.isActive || patient.mergedIntoPatientId) throw new NotFoundError('Active patient not found');

      let visit: PatientVisit | null = null;
      if (input.visitId) {
        visit = await manager.getRepository(PatientVisit).createQueryBuilder('visit').setLock('pessimistic_write')
          .where('visit.id = :id', { id: input.visitId }).getOne();
        if (!visit || visit.patientId !== patient.id) throw new ValidationError('This visit does not belong to the patient');
        if (visit.status === 'cancelled') throw new ConflictError('This visit was cancelled');
      }

      const linkedDoctor = userId ? await manager.getRepository(Doctor).findOne({ where: { accountUserId: userId, isActive: true } }) : null;
      const doctorId = linkedDoctor?.id ?? visit?.doctorId ?? null;

      const ids = input.items.map((item) => item.medicationId).filter((id): id is number => Boolean(id));
      // Medicines typed by the doctor that the hospital does not stock (patient buys outside).
      const outsideNames = input.items.filter((item) => !item.medicationId).map((item) => item.medicineName!.trim());
      // No medicines is allowed: the doctor may skip them and print diagnosis, tests and advice only.
      const medicines = ids.length ? await manager.getRepository(Medication).createQueryBuilder('m').where('m.id IN (:...ids)', { ids }).getMany() : [];
      const byId = new Map(medicines.map((m) => [m.id, m]));
      for (const [index, item] of input.items.entries()) {
        if (!item.medicationId) continue;
        const medicine = byId.get(item.medicationId);
        if (!medicine || !medicine.isActive) throw new ValidationError(`Medicine ${index + 1} is not in the active catalog`);
      }
      // Allergy check against brand, generic and each ingredient of a combination, plus typed (outside) medicine names.
      const names = medicines.flatMap((m) => [m.brandName, m.genericName, ...m.genericName.split('+').map((part) => part.trim())]);
      await assertNoRecordedAllergy(manager, patient.id, [...names, ...outsideNames]);
      if (outsideNames.length) {
        // A typed name like "Tab. Amoxicillin 500" must still trip an "Amoxicillin" allergy.
        const norm = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        const allergies = await manager.getRepository(PatientAllergy).find({ where: { patientId: patient.id } });
        for (const typed of outsideNames) {
          const hit = allergies.find((a) => norm(a.allergen).length >= 3 && ` ${norm(typed)} `.includes(` ${norm(a.allergen)} `));
          if (hit) throw new ConflictError(`Recorded allergy to ${hit.allergen} ("${typed}"). Review the patient's allergy record before proceeding.`);
        }
      }
      // Interactions (incl. the patient's current medicines), daily dose limits, once-weekly drugs and age cautions:
      // serious alerts need a written reason, which is kept in the patient audit log.
      const safety = await drugSafetyService.assertReviewed(manager, patient.id, input.items, input.safetyOverrideReason);
      const override = overrideSummary(safety, input.safetyOverrideReason);

      const rxNumber = await nextSequenceNumber(manager, 'OPRX', 'RX', 6);
      const header = await manager.getRepository(OpPrescription).save(manager.getRepository(OpPrescription).create({
        rxNumber, patientId: patient.id, visitId: visit?.id ?? null, doctorId,
        chiefComplaint: input.chiefComplaint?.trim() || visit?.chiefComplaint || null,
        diagnosis: input.diagnosis.trim(), examinationNotes: input.examinationNotes?.trim() || null,
        investigations: input.investigations?.trim() || null, advice: input.advice?.trim() || null,
        followUpDate: input.followUpDate ?? null, status: 'active', printCount: 0, createdById: userId,
      }));
      const repo = manager.getRepository(Prescription);
      for (const item of input.items) {
        const medicine = item.medicationId ? byId.get(item.medicationId)! : null;
        await repo.save(repo.create({
          patientId: patient.id, encounterId: null, medicationId: medicine?.id ?? null, medicineName: medicine?.brandName ?? item.medicineName!.trim(),
          dosage: item.dosage, frequency: item.frequency, durationDays: item.durationDays, quantityPrescribed: item.quantity,
          route: item.route, instructions: item.instructions?.trim() || null, status: 'active', createdById: userId, opPrescriptionId: header.id,
        }));
      }

      if (visit && !visit.checkedOutAt && visit.status !== 'completed') {
        if (visit.status === 'in_progress') {
          visit.status = 'consulting';
          visit.consultationStartedAt = new Date();
          visit.consultationStartedById = userId;
        }
        if (input.completeConsultation && !visit.consultationCompletedAt) visit.consultationCompletedAt = new Date();
        await manager.save(visit);
        // Saving the prescription ends the OP visit: check the patient out automatically.
        if (input.completeConsultation) await closeOpVisit(manager, visit, userId, `OP visit ${visit.visitNumber} checked out when prescription ${rxNumber} was saved`);
      }

      await manager.getRepository(PatientAuditLog).save(manager.create(PatientAuditLog, {
        patientId: patient.id, action: 'op_prescription_created', changedById: userId,
        changeSummary: `OP prescription ${rxNumber} with ${input.items.length} medicine(s)`, beforeData: null,
        afterData: JSON.stringify({ opPrescriptionId: header.id, visitId: visit?.id ?? null, medicationIds: ids, outsideMedicines: outsideNames, ...(override ? { safetyOverride: override } : {}) }),
      }));
      if (override) {
        await manager.getRepository(PatientAuditLog).save(manager.create(PatientAuditLog, {
          patientId: patient.id, action: 'drug_safety_override', changedById: userId,
          changeSummary: `Safety alerts overridden on ${rxNumber}: ${override.alerts.join('; ')}`.slice(0, 500), beforeData: null,
          afterData: JSON.stringify({ opPrescriptionId: header.id, ...override }),
        }));
      }
      return detail(manager, header.id);
    });
  },

  get(id: number) { return detail(AppDataSource.manager, id); },

  async list(query: { patientId?: number; visitId?: number }) {
    const qb = AppDataSource.getRepository(OpPrescription).createQueryBuilder('rx').orderBy('rx.created_at', 'DESC').addOrderBy('rx.id', 'DESC').take(200);
    if (query.patientId) qb.andWhere('rx.patient_id = :patientId', { patientId: query.patientId });
    if (query.visitId) qb.andWhere('rx.visit_id = :visitId', { visitId: query.visitId });
    const rows = await qb.getMany();
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const [items, doctors]: [Array<{ opId: number; medicationId: number | null; medicineName: string; dosage: string | null; frequency: string | null; durationDays: number | null; quantity: number | null; route: string; instructions: string | null }>, Array<{ id: number; name: string }>] = await Promise.all([
      AppDataSource.query(`SELECT op_prescription_id AS opId, medication_id AS medicationId, medicine_name AS medicineName, dosage, frequency,
        duration_days AS durationDays, quantity_prescribed AS quantity, route, instructions FROM prescriptions WHERE op_prescription_id IN (?) ORDER BY id`, [ids]),
      AppDataSource.query('SELECT id, name FROM doctor_master WHERE id IN (?)', [[...new Set(rows.map((r) => r.doctorId ?? 0))]]),
    ]);
    const doctorName = new Map(doctors.map((d) => [Number(d.id), d.name]));
    return rows.map((rx) => ({
      id: rx.id, rxNumber: rx.rxNumber, status: rx.status, createdAt: rx.createdAt, visitId: rx.visitId, diagnosis: rx.diagnosis,
      chiefComplaint: rx.chiefComplaint, advice: rx.advice, investigations: rx.investigations, followUpDate: rx.followUpDate,
      doctorName: rx.doctorId ? doctorName.get(rx.doctorId) ?? null : null,
      items: items.filter((item) => Number(item.opId) === rx.id).map(({ opId: _opId, ...item }) => item),
    }));
  },

  /** Latest prescriptions across all patients, for the Prescriptions page. */
  async recent(limit = 25) {
    const rows = await AppDataSource.query(
      `SELECT rx.id, rx.rx_number AS rxNumber, rx.status, rx.created_at AS createdAt, rx.diagnosis, rx.patient_id AS patientId,
         p.mrd_number AS uhid, TRIM(CONCAT_WS(' ', p.first_name, p.last_name)) AS patientName, d.name AS doctorName,
         (SELECT COUNT(*) FROM prescriptions pr WHERE pr.op_prescription_id = rx.id) AS medicineCount
       FROM op_prescriptions rx JOIN patients p ON p.id = rx.patient_id LEFT JOIN doctor_master d ON d.id = rx.doctor_id
       ORDER BY rx.created_at DESC, rx.id DESC LIMIT ?`, [limit]) as Array<Record<string, unknown>>;
    return rows.map((r) => ({ ...r, id: Number(r.id), patientId: Number(r.patientId), medicineCount: Number(r.medicineCount) }));
  },
  async markPrinted(id: number, userId: number | null) {
    return AppDataSource.transaction(async (manager) => {
      const rx = await manager.getRepository(OpPrescription).findOne({ where: { id } });
      if (!rx) throw new NotFoundError('Prescription not found');
      await manager.query('UPDATE op_prescriptions SET print_count = print_count + 1 WHERE id = ?', [id]);
      await manager.getRepository(PatientAuditLog).save(manager.create(PatientAuditLog, {
        patientId: rx.patientId, action: 'op_prescription_printed', changedById: userId,
        changeSummary: `OP prescription ${rx.rxNumber} printed`, beforeData: null, afterData: null,
      }));
      return detail(manager, id);
    });
  },

  /** Cancel a prescription written in error. Not allowed once the pharmacy has dispensed any of it. */
  async cancel(id: number, reason: string, userId: number | null) {
    return AppDataSource.transaction(async (manager) => {
      const rx = await manager.getRepository(OpPrescription).createQueryBuilder('rx').setLock('pessimistic_write').where('rx.id = :id', { id }).getOne();
      if (!rx) throw new NotFoundError('Prescription not found');
      if (rx.status === 'cancelled') throw new ConflictError('Prescription is already cancelled');
      if (await dispensedCount(manager, id)) throw new ConflictError('Pharmacy has already dispensed from this prescription; it cannot be cancelled');
      await manager.query("UPDATE op_prescriptions SET status = 'cancelled' WHERE id = ?", [id]);
      await manager.query("UPDATE prescriptions SET status = 'stopped' WHERE op_prescription_id = ?", [id]);
      await manager.getRepository(PatientAuditLog).save(manager.create(PatientAuditLog, {
        patientId: rx.patientId, action: 'op_prescription_cancelled', changedById: userId,
        changeSummary: `OP prescription ${rx.rxNumber} cancelled: ${reason}`, beforeData: null, afterData: null,
      }));
      return detail(manager, id);
    });
  },
};
