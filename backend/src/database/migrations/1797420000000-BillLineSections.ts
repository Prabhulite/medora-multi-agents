import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * OP bill lines can name their section (e.g. "Laboratory Services", "Medical & Surgery") and the doctor, so the printed
 * bill groups lines under headings with "Item | Doctor" like the inpatient bill. Both optional: older bills print as before.
 */
export class BillLineSections1797420000000 implements MigrationInterface {
  name = 'BillLineSections1797420000000';
  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `invoice_items` ADD `section` varchar(80) NULL, ADD `doctor_id` int unsigned NULL');
    await q.query('ALTER TABLE `invoice_items` ADD CONSTRAINT `FK_invoice_items_doctor` FOREIGN KEY (`doctor_id`) REFERENCES `doctor_master`(`id`) ON DELETE SET NULL');
  }
  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `invoice_items` DROP FOREIGN KEY `FK_invoice_items_doctor`');
    await q.query('ALTER TABLE `invoice_items` DROP COLUMN `doctor_id`, DROP COLUMN `section`');
  }
}
