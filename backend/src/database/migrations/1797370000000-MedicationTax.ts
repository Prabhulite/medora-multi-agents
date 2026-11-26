import type { MigrationInterface, QueryRunner } from 'typeorm';

/** HSN code and GST rate per medicine, printed on the pharmacy bill. MRP stays GST-inclusive. Empty for existing medicines. */
export class MedicationTax1797370000000 implements MigrationInterface {
  name = 'MedicationTax1797370000000';
  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `medications` ADD `hsn_code` varchar(20) NULL, ADD `gst_rate` decimal(5,2) NULL');
  }
  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `medications` DROP COLUMN `gst_rate`, DROP COLUMN `hsn_code`');
  }
}
