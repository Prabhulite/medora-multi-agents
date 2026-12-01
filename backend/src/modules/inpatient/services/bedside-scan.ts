/**
 * Bedside barcode checks for giving medicines on the ward ("right patient, right medicine, right time").
 * The wristband barcode carries the admission number; the patient's MRD/UHID number is accepted too.
 * A medicine pack scans by its barcode (EAN/GS1) or by Medora's medicine code.
 */
import type { EntityManager } from 'typeorm';
import { Medication, MedicationAdministration } from '../../../database/entities/index.js';
import { ConflictError } from '../../../shared/errors/AppError.js';
import { dosesPerDay } from '../../clinical/services/drug-safety.js';

/** Scanners may add spaces or lower-case letters; GS1 scans may carry "]C1"/"]E0" symbology prefixes. */
export function normalizeScan(value: string | null | undefined): string {
  return (value ?? '').trim().replace(/^\][A-Za-z]\d/, '').replace(/\s+/g, '').toUpperCase();
}

/** GS1 data: "(01)08901234567890(17)..." or "0108901234567890..." → the 14-digit GTIN; EAN-13 → padded GTIN. */
export function gtinOf(scan: string): string | null {
  const s = normalizeScan(scan).replace(/[()]/g, '');
  const ai = /^01(\d{14})/.exec(s);
  if (ai) return ai[1];
  if (/^\d{8}$|^\d{12,14}$/.test(s)) return s.padStart(14, '0');
  return null;
}

export function wristbandMatches(scan: string, admissionNumber: string, mrdNumber: string | null | undefined): boolean {
  const s = normalizeScan(scan);
  return Boolean(s) && (s === normalizeScan(admissionNumber) || (Boolean(mrdNumber) && s === normalizeScan(mrdNumber)));
}

export async function findMedicineByScan(manager: EntityManager, scan: string): Promise<Medication | null> {
  const s = normalizeScan(scan);
  if (!s) return null;
  const repo = manager.getRepository(Medication);
  const byCode = await repo.createQueryBuilder('m').where('UPPER(REPLACE(m.barcode, \' \', \'\')) = :s OR UPPER(m.medicine_code) = :s', { s }).getOne();
  if (byCode) return byCode;
  const gtin = gtinOf(s);
  if (!gtin) return null;
  // Stored as EAN-13 but scanned as GS1/GTIN-14 (or the other way round): compare as 14 digits.
  const candidates = await repo.createQueryBuilder('m').where('m.barcode IS NOT NULL').andWhere('m.barcode REGEXP \'^[0-9]{8,14}$\'').getMany();
  return candidates.find((m) => m.barcode && m.barcode.padStart(14, '0') === gtin) ?? null;
}

/**
 * Too soon after the last dose of the same order? Allowed gap is half the dosing interval (e.g. 6 h for twice a day);
 * a "once / STAT" order given before is a repeat. "As needed" orders are not limited here.
 */
export async function assertNotTooSoon(manager: EntityManager, prescription: { id: number; frequency: string | null; medicineName: string }, confirmEarly: boolean) {
  if (confirmEarly) return;
  const frequency = (prescription.frequency ?? '').trim();
  const perDay = dosesPerDay(frequency);
  if (perDay === null || perDay <= 0) return;
  const last = await manager.getRepository(MedicationAdministration).findOne({ where: { prescriptionId: prescription.id, outcome: 'given' }, order: { recordedAt: 'DESC' } });
  if (!last) return;
  const minutesSince = (Date.now() - new Date(last.recordedAt).getTime()) / 60000;
  const once = /\bstat\b/i.test(frequency);
  const minGapMinutes = once ? Number.POSITIVE_INFINITY : (24 * 60) / perDay / 2;
  if (minutesSince >= minGapMinutes) return;
  const ago = minutesSince < 90 ? `${Math.max(1, Math.round(minutesSince))} min` : `${(minutesSince / 60).toFixed(1)} h`;
  throw new ConflictError(
    once
      ? `${prescription.medicineName} is a one-time order and was already given ${ago} ago.`
      : `${prescription.medicineName} was given ${ago} ago (${frequency}). This dose looks too early.`,
    { reason: 'DOSE_TOO_SOON', lastGivenAt: last.recordedAt, minutesSince: Math.round(minutesSince) },
  );
}
