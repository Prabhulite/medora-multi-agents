import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A ward's rate can also carry nursing and housekeeping per day and a one-time admission charge. They are added to the
 * inpatient bill together with room rent (each day of the stay), under their own headings. All optional.
 */
export class WardDailyCharges1797430000000 implements MigrationInterface {
  name = 'WardDailyCharges1797430000000';
  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `inpatient_room_tariffs` ADD `nursing_rate` decimal(14,2) NULL, ADD `housekeeping_rate` decimal(14,2) NULL, ADD `admission_fee` decimal(14,2) NULL');
  }
  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `inpatient_room_tariffs` DROP COLUMN `admission_fee`, DROP COLUMN `housekeeping_rate`, DROP COLUMN `nursing_rate`');
  }
}
