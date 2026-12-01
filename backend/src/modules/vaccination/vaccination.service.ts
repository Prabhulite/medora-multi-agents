import { AppDataSource } from '../../config/data-source.js';
import { Patient } from '../../database/entities/Patient.js';
import { PatientImmunization } from '../../database/entities/PatientImmunization.js';
import { Vaccine } from '../../database/entities/Vaccine.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import type { z } from 'zod';
import type { batchRecordSchema, catalogSchema, recordSchema, reportSchema, updateVaccineSchema } from './vaccination.validators.js';

type CatalogInput = z.infer<typeof catalogSchema>;
type RecordInput = z.infer<typeof recordSchema>;
type ReportInput = z.infer<typeof reportSchema>;
type UpdateVaccineInput = z.infer<typeof updateVaccineSchema>;
type BatchInput = z.infer<typeof batchRecordSchema>;

export const vaccinationService = {
  catalog() { return AppDataSource.getRepository(Vaccine).find({ order: { name: 'ASC' } }); },
  async addVaccine(input: CatalogInput) {
    const repo = AppDataSource.getRepository(Vaccine);
    if (await repo.exist({ where: { code: input.code } })) throw new ConflictError('Vaccine code already exists');
    return repo.save(repo.create({ ...input, price: input.price ?? null }));
  },
  async updateVaccine(id: number, input: UpdateVaccineInput) {
    const repo = AppDataSource.getRepository(Vaccine);
    const vaccine = await repo.findOneBy({ id });
    if (!vaccine) throw new NotFoundError('Vaccine not found');
    if (input.name !== undefined) vaccine.name = input.name;
    if (input.price !== undefined) vaccine.price = input.price;
    if (input.isActive !== undefined) vaccine.isActive = input.isActive;
    return repo.save(vaccine);
  },
  /** Records several vaccines for one patient in one go: all are saved or none. Returns each with its price for billing. */
  async addRecords(input: BatchInput, userId: number) {
    if (input.administeredOn > new Date().toISOString().slice(0, 10)) throw new ValidationError('Administration date cannot be in the future');
    return AppDataSource.transaction(async (manager) => {
      const patient = await manager.getRepository(Patient).findOneBy({ id: input.patientId });
      if (!patient || !patient.isActive || patient.mergedIntoPatientId) throw new NotFoundError('Active patient not found');
      const saved: Array<{ id: number; vaccineId: number; vaccineName: string; doseNumber: number; price: number | null }> = [];
      for (const item of input.items) {
        const vaccine = await manager.getRepository(Vaccine).findOneBy({ id: item.vaccineId });
        if (!vaccine || !vaccine.isActive) throw new NotFoundError('Active vaccine not found');
        const repo = manager.getRepository(PatientImmunization);
        if (await repo.exist({ where: { patientId: input.patientId, vaccineId: item.vaccineId, doseNumber: item.doseNumber } })) {
          throw new ConflictError(`${vaccine.name} dose ${item.doseNumber} is already recorded for this patient`);
        }
        const row = await repo.save(repo.create({
          patientId: input.patientId, vaccineId: item.vaccineId, doseNumber: item.doseNumber, administeredOn: input.administeredOn,
          nextDueOn: item.nextDueOn || null, lotNumber: item.lotNumber || null, remarks: input.remarks || null, recordedByUserId: userId,
        }));
        saved.push({ id: row.id, vaccineId: vaccine.id, vaccineName: vaccine.name, doseNumber: item.doseNumber, price: vaccine.price });
      }
      return saved;
    });
  },
  async records(patientId?: number) {
    const qb = AppDataSource.getRepository(PatientImmunization).createQueryBuilder('r')
      .innerJoin(Patient, 'p', 'p.id = r.patient_id')
      .innerJoin(Vaccine, 'v', 'v.id = r.vaccine_id')
      .select(['r.id AS id', 'r.patient_id AS patientId', 'p.mrd_number AS mrdNumber', 'p.first_name AS firstName', 'p.last_name AS lastName', 'r.vaccine_id AS vaccineId', 'v.name AS vaccineName', 'r.dose_number AS doseNumber', 'r.administered_on AS administeredOn', 'r.next_due_on AS nextDueOn', 'r.lotNumber AS lotNumber', 'r.remarks AS remarks'])
      .orderBy('r.administered_on', 'DESC').addOrderBy('r.id', 'DESC').limit(500);
    if (patientId) qb.where('r.patient_id = :patientId', { patientId });
    const rows = await qb.getRawMany();
    if (!rows.length) return rows;
    // The bill made with the vaccination (Record vaccination → "Create bill"): same patient, same day, and a line for this
    // vaccine and dose. Shows Paid / Balance due / Not billed in the list.
    const bills: Array<Record<string, unknown>> = await AppDataSource.query(
      `SELECT r.id AS recordId, i.id AS invoiceId, i.invoice_number AS invoiceNumber, i.total AS total, i.paid_amount AS paid, i.balance_amount AS balance
       FROM patient_immunizations r JOIN vaccines v ON v.id = r.vaccine_id
       JOIN invoices i ON i.patient_id = r.patient_id AND i.status <> 'cancelled' AND i.notes LIKE CONCAT('Vaccination | Date: ', DATE_FORMAT(r.administered_on, '%Y-%m-%d'), '%')
       WHERE r.id IN (${rows.map(() => '?').join(',')})
         AND EXISTS (SELECT 1 FROM invoice_items it WHERE it.invoice_id = i.id AND it.description LIKE CONCAT('Vaccine: ', v.name, ' (dose ', r.dose_number, ')%'))`,
      rows.map((r) => r.id));
    const byRecord = new Map(bills.map((b) => [Number(b.recordId), b]));
    return rows.map((r) => {
      const bill = byRecord.get(Number(r.id));
      return { ...r, invoiceId: bill ? Number(bill.invoiceId) : null, invoiceNumber: bill ? String(bill.invoiceNumber) : null, billTotal: bill ? Number(bill.total) : null, billPaid: bill ? Number(bill.paid) : null, billBalance: bill ? Number(bill.balance) : null };
    });
  },
  async addRecord(input: RecordInput, userId: number) {
    const patient = await AppDataSource.getRepository(Patient).findOneBy({ id: input.patientId });
    if (!patient || !patient.isActive || patient.mergedIntoPatientId) throw new NotFoundError('Active patient not found');
    const vaccine = await AppDataSource.getRepository(Vaccine).findOneBy({ id: input.vaccineId });
    if (!vaccine || !vaccine.isActive) throw new NotFoundError('Active vaccine not found');
    if (input.administeredOn > new Date().toISOString().slice(0, 10)) throw new ValidationError('Administration date cannot be in the future');
    const repo = AppDataSource.getRepository(PatientImmunization);
    if (await repo.exist({ where: { patientId: input.patientId, vaccineId: input.vaccineId, doseNumber: input.doseNumber } })) throw new ConflictError('This dose is already recorded for the patient');
    try { return await repo.save(repo.create({ ...input, nextDueOn: input.nextDueOn || null, lotNumber: input.lotNumber || null, remarks: input.remarks || null, recordedByUserId: userId })); }
    catch (error) { if ((error as { code?: string }).code === 'ER_DUP_ENTRY') throw new ConflictError('This dose is already recorded for the patient'); throw error; }
  },
  async report(input: ReportInput) {
    const qb = AppDataSource.getRepository(PatientImmunization).createQueryBuilder('r')
      .innerJoin(Patient, 'p', 'p.id = r.patient_id').innerJoin(Vaccine, 'v', 'v.id = r.vaccine_id')
      .select(['r.id AS id', 'p.mrd_number AS mrdNumber', 'p.first_name AS firstName', 'p.last_name AS lastName', 'v.name AS vaccineName', 'r.dose_number AS doseNumber', 'r.administered_on AS administeredOn', 'r.next_due_on AS nextDueOn'])
      .orderBy('r.administered_on', 'DESC').addOrderBy('r.id', 'DESC').limit(1000);
    if (input.from) qb.andWhere('r.administered_on >= :from', { from: input.from });
    if (input.to) qb.andWhere('r.administered_on <= :to', { to: input.to });
    if (input.vaccineId) qb.andWhere('r.vaccine_id = :vaccineId', { vaccineId: input.vaccineId });
    return qb.getRawMany();
  },
};
