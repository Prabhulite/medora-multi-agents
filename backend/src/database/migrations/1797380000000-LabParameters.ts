import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Multi-parameter lab tests (e.g. CBC: Hb, WBC, platelets): the test lists its parameters, each order stores one value per parameter. */
export class LabParameters1797380000000 implements MigrationInterface {
  name = 'LabParameters1797380000000';
  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `laboratory_tests` ADD `parameters` json NULL');
    await q.query('ALTER TABLE `laboratory_orders` ADD `result_values` json NULL');
  }
  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `laboratory_orders` DROP COLUMN `result_values`');
    await q.query('ALTER TABLE `laboratory_tests` DROP COLUMN `parameters`');
  }
}
