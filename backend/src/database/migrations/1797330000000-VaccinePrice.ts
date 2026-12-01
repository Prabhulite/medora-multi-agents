import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Price per vaccine dose, so vaccinations can be billed in one step. Empty means "enter at billing". */
export class VaccinePrice1797330000000 implements MigrationInterface {
  name = 'VaccinePrice1797330000000';
  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `vaccines` ADD `price` decimal(10,2) NULL');
  }
  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `vaccines` DROP COLUMN `price`');
  }
}
