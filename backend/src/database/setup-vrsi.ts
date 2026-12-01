/**
 * Fills the hospital profile (name, address, phone, email, website, logo) for Medora Multi Speciality Hospital
 * (the letterhead name and logo are Medora; the address, phone, email, website and GSTIN are the hospital's own).
 * Safe to run more than once. The GSTIN is a PLACEHOLDER: enter the real one under Hospital Profile.
 *
 *   npx tsx src/database/setup-vrsi.ts
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppDataSource } from '../config/data-source.js';
import { hospitalProfileService } from '../modules/hospital-profile/services/hospital-profile.service.js';
import { upsertHospitalProfileSchema } from '../modules/hospital-profile/validators/hospital-profile.validators.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const logo = `data:image/png;base64,${readFileSync(path.join(here, 'assets', 'medora-logo.png')).toString('base64')}`;

async function main() {
  await AppDataSource.initialize();
  try {
    const current = await hospitalProfileService.get().catch(() => null) as { hospitalCode?: string } | null;
    await hospitalProfileService.upsert(upsertHospitalProfileSchema.parse({
      hospitalName: 'Medora Multi Speciality Hospital',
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

  } finally {
    await AppDataSource.destroy();
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
