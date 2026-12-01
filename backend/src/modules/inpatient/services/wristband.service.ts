import { AppDataSource } from '../../../config/data-source.js';
import { Admission, Bed, Doctor, Medication, Patient, PatientAllergy, Ward } from '../../../database/entities/index.js';
import { ConflictError, NotFoundError } from '../../../shared/errors/AppError.js';
import { findMedicineByScan, normalizeScan } from './bedside-scan.js';

function ageText(patient: Patient): string {
  if (patient.dateOfBirth) {
    const dob = new Date(`${patient.dateOfBirth}T00:00:00`);
    const now = new Date();
    let years = now.getFullYear() - dob.getFullYear();
    if (now < new Date(now.getFullYear(), dob.getMonth(), dob.getDate())) years -= 1;
    if (years >= 2) return `${years} y`;
    const months = (now.getFullYear() - dob.getFullYear()) * 12 + now.getMonth() - dob.getMonth() - (now.getDate() < dob.getDate() ? 1 : 0);
    return `${Math.max(0, months)} m`;
  }
  return patient.ageYears !== null && patient.ageYears !== undefined ? `${patient.ageYears} y` : '';
}

export const wristbandService = {
  /** Everything printed on an inpatient wristband; the barcode carries the admission number. */
  async wristband(admissionId: number) {
    const admission = await AppDataSource.getRepository(Admission).findOne({ where: { id: admissionId } });
    if (!admission) throw new NotFoundError('Admission not found');
    const [patient, bed, allergies, doctor] = await Promise.all([
      AppDataSource.getRepository(Patient).findOne({ where: { id: admission.patientId } }),
      AppDataSource.getRepository(Bed).findOne({ where: { id: admission.bedId } }),
      AppDataSource.getRepository(PatientAllergy).find({ where: { patientId: admission.patientId } }),
      admission.doctorId ? AppDataSource.getRepository(Doctor).findOne({ where: { id: admission.doctorId } }) : Promise.resolve(null),
    ]);
    if (!patient) throw new NotFoundError('Patient not found');
    const ward = bed ? await AppDataSource.getRepository(Ward).findOne({ where: { id: bed.wardId } }) : null;
    return {
      barcode: admission.admissionNumber,
      admissionNumber: admission.admissionNumber,
      mrdNumber: patient.mrdNumber,
      patientName: [patient.firstName, patient.lastName].filter(Boolean).join(' '),
      gender: patient.gender,
      age: ageText(patient),
      dateOfBirth: patient.dateOfBirth,
      bloodGroup: patient.bloodGroup,
      wardName: ward?.name ?? null,
      bedNumber: bed?.number ?? null,
      admittedAt: admission.admittedAt,
      doctorName: doctor?.name ?? null,
      allergies: allergies.map((a) => a.allergen),
      status: admission.status,
    };
  },

  /** What a medicine barcode is, so the nurse sees the name the moment it is scanned. */
  async medicineByScan(code: string) {
    const medicine = await findMedicineByScan(AppDataSource.manager, code);
    if (!medicine) throw new NotFoundError('No medicine on the list has this barcode');
    return { id: medicine.id, brandName: medicine.brandName, genericName: medicine.genericName, strength: medicine.strength, form: medicine.form, barcode: medicine.barcode, medicineCode: medicine.medicineCode };
  },

  /** Store (or clear) a medicine's pack barcode. One barcode belongs to one medicine. */
  async setMedicineBarcode(medicationId: number, barcode: string | null) {
    const repo = AppDataSource.getRepository(Medication);
    const medicine = await repo.findOne({ where: { id: medicationId } });
    if (!medicine) throw new NotFoundError('Medicine not found');
    const value = barcode ? normalizeScan(barcode) : null;
    if (value) {
      const other = await repo.createQueryBuilder('m').where('UPPER(REPLACE(m.barcode, \' \', \'\')) = :v AND m.id <> :id', { v: value, id: medicationId }).getOne();
      if (other) throw new ConflictError(`This barcode is already on ${other.brandName}`);
    }
    medicine.barcode = value;
    await repo.save(medicine);
    return { id: medicine.id, barcode: medicine.barcode };
  },
};
