import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Report builder: saved report definitions (private to their author, or shared with everyone who can run reports). */
export class SavedReports1797520000000 implements MigrationInterface {
  name = 'SavedReports1797520000000';
  public async up(q: QueryRunner): Promise<void> {
    if (await q.hasTable('saved_reports')) return;
    await q.query(`CREATE TABLE saved_reports (
      id int UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      name varchar(120) NOT NULL,
      dataset varchar(40) NOT NULL,
      definition json NOT NULL,
      is_shared tinyint NOT NULL DEFAULT 0,
      created_by_id int UNSIGNED NULL,
      created_at timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      updated_at timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
      INDEX idx_saved_reports_owner (created_by_id),
      CONSTRAINT fk_saved_reports_user FOREIGN KEY (created_by_id) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  }
  public async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE saved_reports');
  }
}
