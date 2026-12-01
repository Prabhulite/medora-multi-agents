import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Barcode medication administration (ward).
 * - medications.barcode: the pack barcode (EAN/GS1) so a scan finds the medicine; Medora's medicine code also works.
 * - medication_administrations: what was scanned and whether both scans matched (patient wristband + medicine),
 *   or why scanning was skipped; and whether an early dose was confirmed.
 */
export class BarcodeMedicationAdministration1797490000000 implements MigrationInterface {
  name = 'BarcodeMedicationAdministration1797490000000';
  public async up(q: QueryRunner): Promise<void> {
    if (!(await q.hasColumn('medications', 'barcode'))) {
      await q.query('ALTER TABLE medications ADD COLUMN barcode varchar(64) NULL, ADD INDEX idx_medications_barcode (barcode)');
    }
    if (!(await q.hasColumn('medication_administrations', 'verified_by_scan'))) {
      await q.query(`ALTER TABLE medication_administrations
        ADD COLUMN patient_scan varchar(80) NULL,
        ADD COLUMN medicine_scan varchar(80) NULL,
        ADD COLUMN verified_by_scan tinyint NOT NULL DEFAULT 0,
        ADD COLUMN scan_skip_reason varchar(300) NULL,
        ADD COLUMN early_dose_confirmed tinyint NOT NULL DEFAULT 0`);
    }
  }
  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE medication_administrations
      DROP COLUMN early_dose_confirmed, DROP COLUMN scan_skip_reason, DROP COLUMN verified_by_scan, DROP COLUMN medicine_scan, DROP COLUMN patient_scan`);
    await q.query('ALTER TABLE medications DROP INDEX idx_medications_barcode, DROP COLUMN barcode');
  }
}
