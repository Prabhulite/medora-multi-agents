import type { EntityManager } from 'typeorm';
import { AppDataSource } from '../../../config/data-source.js';
import { HospitalProfile } from '../../../database/entities/index.js';

/** Name used on screens and prints until the hospital profile is filled in. */
export const DEFAULT_HOSPITAL_NAME = 'Medora';

/** What every printout and screen header needs about the hospital. Never fails: falls back to the default name. */
export async function hospitalLetterhead(manager: EntityManager = AppDataSource.manager) {
  const [p] = await manager.getRepository(HospitalProfile).find({ order: { id: 'ASC' }, take: 1 });
  return {
    hospitalName: p?.hospitalName?.trim() || DEFAULT_HOSPITAL_NAME,
    address: p?.address ?? null, city: p?.city ?? null, state: p?.state ?? null, pincode: p?.pincode ?? null,
    contactNumber: p?.contactNumber ?? null, email: p?.email ?? null, website: p?.website ?? null,
    registrationNumber: p?.registrationNumber ?? null, gstNumber: p?.gstNumber ?? null, logoData: p?.logoData ?? null,
  };
}
