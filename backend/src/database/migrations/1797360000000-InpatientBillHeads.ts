import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Bill heading per inpatient charge (Consultation, Nursing, Laboratory, Theatre…). Empty for older lines; they are grouped by their old category. */
export class InpatientBillHeads1797360000000 implements MigrationInterface {
  name = 'InpatientBillHeads1797360000000';
  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `inpatient_charges` ADD `bill_head` varchar(40) NULL AFTER `category`');
  }
  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `inpatient_charges` DROP COLUMN `bill_head`');
  }
}
