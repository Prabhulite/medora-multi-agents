import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Price list of operations: for each operation the surgeon, anaesthetist, assistant, theatre and consumables charges.
 * The surgery bill fills its lines from here (staff can still change any rate on the bill).
 */
export class SurgeryProcedureRates1797470000000 implements MigrationInterface {
  name = 'SurgeryProcedureRates1797470000000';
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE surgery_procedures (
      id int UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      name varchar(150) NOT NULL,
      surgeon_fee decimal(12,2) NOT NULL DEFAULT 0,
      anaesthetist_fee decimal(12,2) NOT NULL DEFAULT 0,
      assistant_fee decimal(12,2) NOT NULL DEFAULT 0,
      theatre_charge decimal(12,2) NOT NULL DEFAULT 0,
      consumables_charge decimal(12,2) NOT NULL DEFAULT 0,
      notes varchar(500) NULL,
      is_active tinyint NOT NULL DEFAULT 1,
      created_at timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      updated_at timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
      UNIQUE KEY uq_surgery_procedures_name (name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  }
  public async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE surgery_procedures');
  }
}
