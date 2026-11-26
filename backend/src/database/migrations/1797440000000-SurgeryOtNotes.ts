import type { MigrationInterface, QueryRunner } from 'typeorm';

/** OT record for each surgery: anaesthesia type, operative notes and implants used (printed on the discharge summary). */
export class SurgeryOtNotes1797440000000 implements MigrationInterface {
  name = 'SurgeryOtNotes1797440000000';
  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `surgery_cases` ADD `anaesthesia_type` varchar(60) NULL, ADD `operative_notes` text NULL, ADD `implants` text NULL');
  }
  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `surgery_cases` DROP COLUMN `implants`, DROP COLUMN `operative_notes`, DROP COLUMN `anaesthesia_type`');
  }
}
