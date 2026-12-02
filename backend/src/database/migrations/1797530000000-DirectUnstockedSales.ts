import type { MigrationInterface, QueryRunner } from 'typeorm';

export class DirectUnstockedSales1797530000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE `pharmacy_unstocked_sales` MODIFY `prescription_id` int unsigned NULL');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const [row] = await queryRunner.query('SELECT COUNT(*) AS count FROM `pharmacy_unstocked_sales` WHERE `prescription_id` IS NULL');
    if (Number(row.count) > 0) throw new Error('Cannot revert while direct unstocked sales exist');
    await queryRunner.query('ALTER TABLE `pharmacy_unstocked_sales` MODIFY `prescription_id` int unsigned NOT NULL');
  }
}
