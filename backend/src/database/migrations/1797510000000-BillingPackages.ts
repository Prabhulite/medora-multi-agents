import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Package billing (fixed-price treatment packages) on inpatient bills.
 * - billing_packages: the price list of packages (price, included days, which bill heads they cover).
 * - inpatient_bill_packages: a package applied to an admission's bill (snapshot of price and cover).
 * - inpatient_charges.status 'in_package': a charge covered by the package — shown on the bill, not charged again.
 */
export class BillingPackages1797510000000 implements MigrationInterface {
  name = 'BillingPackages1797510000000';
  public async up(q: QueryRunner): Promise<void> {
    if (await q.hasTable('billing_packages')) return;
    await q.query(`CREATE TABLE billing_packages (
      id int UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      code varchar(40) NOT NULL,
      name varchar(160) NOT NULL,
      price decimal(12,2) NOT NULL,
      gst_rate decimal(5,2) NULL,
      included_days int UNSIGNED NOT NULL DEFAULT 1,
      covered_heads varchar(400) NOT NULL,
      inclusions varchar(2000) NULL,
      exclusions varchar(2000) NULL,
      is_active tinyint NOT NULL DEFAULT 1,
      created_at timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      updated_at timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
      UNIQUE KEY uq_billing_packages_code (code)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await q.query(`CREATE TABLE inpatient_bill_packages (
      id int UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      account_id int UNSIGNED NOT NULL,
      package_id int UNSIGNED NOT NULL,
      name varchar(160) NOT NULL,
      price decimal(12,2) NOT NULL,
      included_days int UNSIGNED NOT NULL,
      covered_heads varchar(400) NOT NULL,
      charge_id int UNSIGNED NULL,
      status enum('active','removed') NOT NULL DEFAULT 'active',
      applied_by_id int UNSIGNED NULL,
      applied_at timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      removed_reason varchar(500) NULL,
      removed_at timestamp NULL,
      INDEX idx_bill_packages_account (account_id, status),
      CONSTRAINT fk_bill_packages_account FOREIGN KEY (account_id) REFERENCES inpatient_billing_accounts(id) ON DELETE CASCADE,
      CONSTRAINT fk_bill_packages_package FOREIGN KEY (package_id) REFERENCES billing_packages(id) ON DELETE RESTRICT,
      CONSTRAINT fk_bill_packages_user FOREIGN KEY (applied_by_id) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await q.query("ALTER TABLE inpatient_charges MODIFY status enum('active','cancelled','in_package') NOT NULL DEFAULT 'active', ADD COLUMN bill_package_id int UNSIGNED NULL, ADD INDEX idx_inpatient_charges_package (bill_package_id)");
  }
  public async down(q: QueryRunner): Promise<void> {
    await q.query("UPDATE inpatient_charges SET status = 'active' WHERE status = 'in_package'");
    await q.query("ALTER TABLE inpatient_charges DROP INDEX idx_inpatient_charges_package, DROP COLUMN bill_package_id, MODIFY status enum('active','cancelled') NOT NULL DEFAULT 'active'");
    await q.query('DROP TABLE inpatient_bill_packages');
    await q.query('DROP TABLE billing_packages');
  }
}
