/**
 * One-time VRSI setup: fills the hospital profile from https://vrsimultispecialityhospital.in/ and adds a sample
 * consultant so OP check-in works from day one. Safe to run more than once: it updates the profile and skips the
 * consultant if one with the same name already exists.
 *
 * The GST number and the consultant are PLACEHOLDERS. Replace them under Hospital Profile and Doctors.
 *
 *   npx tsx src/database/setup-vrsi.ts
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppDataSource } from '../config/data-source.js';
import { Department, Doctor, Specialization } from './entities/index.js';
import { hospitalProfileService } from '../modules/hospital-profile/services/hospital-profile.service.js';
import { doctorService } from '../modules/doctors/services/doctor.service.js';
import { upsertHospitalProfileSchema } from '../modules/hospital-profile/validators/hospital-profile.validators.js';
import { createDoctorSchema } from '../modules/doctors/validators/doctor.validators.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const logo = `data:image/png;base64,${readFileSync(path.join(here, 'assets', 'vrsi-logo.png')).toString('base64')}`;

export const SAMPLE_CONSULTANT_NAME = 'Dr. Sample Consultant';

async function main() {
  await AppDataSource.initialize();
  try {
    const current = await hospitalProfileService.get().catch(() => null) as { hospitalCode?: string } | null;
    await hospitalProfileService.upsert(upsertHospitalProfileSchema.parse({
      hospitalName: 'VRSI Multi Speciality Hospital',
      hospitalCode: current?.hospitalCode || 'VRSI',
      hospitalType: 'multi_speciality',
      gstNumber: '33AAAAA0000A1Z5', // PLACEHOLDER: replace with the real GSTIN
      contactNumber: '044-45556209 / 07200103018',
      email: 'vrsi.hospital@gmail.com',
      address: 'No. 189, Muthukrishnan Street, Bhuvaneshwari Nagar, 1st Main Road Extn, Velachery',
      city: 'Chennai',
      district: 'Chennai',
      state: 'Tamil Nadu',
      country: 'India',
      pincode: '600042',
      website: 'https://vrsimultispecialityhospital.in',
      logoData: logo,
      timeZone: 'Asia/Kolkata',
      currency: 'INR',
    }));
    console.log('Hospital profile updated.');

    if (await AppDataSource.getRepository(Doctor).exist({ where: { name: SAMPLE_CONSULTANT_NAME } })) {
      console.log('Sample consultant already exists; skipped.');
      return;
    }
    const department = await AppDataSource.getRepository(Department).findOneByOrFail({ name: 'General Medicine' });
    const specRepo = AppDataSource.getRepository(Specialization);
    const specialization = await specRepo.findOneBy({ name: 'General Medicine' })
      ?? await specRepo.save(specRepo.create({ code: 'general-medicine', name: 'General Medicine', isActive: true }));
    const doctor = await doctorService.create(createDoctorSchema.parse({
      name: SAMPLE_CONSULTANT_NAME,
      gender: 'male',
      mobileNumber: '9000000001',
      qualification: 'MBBS, MD (General Medicine)',
      specializationId: specialization.id,
      departmentId: department.id,
      medicalRegistrationNumber: 'TNMC-SAMPLE-0001',
      experienceYears: 10,
      designation: 'consultant',
      doctorType: 'in_house',
      consultationDurationMinutes: 10,
      consultationRoom: 'OP Room 1',
      fees: { newConsultationFee: 300, followUpConsultationFee: 200, emergencyConsultationFee: 500 },
      schedule: { availableDays: [1, 2, 3, 4, 5, 6], morningStart: '09:00', morningEnd: '13:00', eveningStart: '17:00', eveningEnd: '20:00', maxPatientsPerSession: 30 },
    }));
    console.log(`Sample consultant added: ${(doctor as { doctorCode?: string }).doctorCode ?? ''} ${SAMPLE_CONSULTANT_NAME}`);
  } finally {
    await AppDataSource.destroy();
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
