import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Emergency patients get a running bill like inpatients (same account, charge and advance tables). The account belongs
 * to the emergency case until the patient is admitted; then its lines and advances move to the inpatient bill and the
 * emergency account is marked 'moved'. Patients who go home from the ER get their final bill from it.
 */
export class EmergencyRunningBill1797460000000 implements MigrationInterface {
  name = 'EmergencyRunningBill1797460000000';
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE inpatient_billing_accounts
      MODIFY admission_id int UNSIGNED NULL,
      MODIFY status enum('open','finalized','moved') NOT NULL DEFAULT 'open',
      ADD emergency_case_id int UNSIGNED NULL AFTER admission_id,
      ADD moved_to_account_id int UNSIGNED NULL AFTER invoice_id,
      ADD UNIQUE KEY uq_inpatient_billing_accounts_emergency (emergency_case_id),
      ADD CONSTRAINT fk_inpatient_billing_accounts_emergency FOREIGN KEY (emergency_case_id) REFERENCES emergency_cases(id) ON DELETE RESTRICT,
      ADD CONSTRAINT fk_inpatient_billing_accounts_moved FOREIGN KEY (moved_to_account_id) REFERENCES inpatient_billing_accounts(id) ON DELETE RESTRICT`);
    await q.query('ALTER TABLE inpatient_charges MODIFY admission_id int UNSIGNED NULL');
    await q.query('ALTER TABLE inpatient_advances MODIFY admission_id int UNSIGNED NULL');
  }
  public async down(q: QueryRunner): Promise<void> {
    const [{ n }] = await q.query('SELECT COUNT(*) AS n FROM inpatient_billing_accounts WHERE emergency_case_id IS NOT NULL');
    if (Number(n) > 0) throw new Error('Emergency running bills exist; remove them before reverting this migration');
    await q.query('ALTER TABLE inpatient_advances MODIFY admission_id int UNSIGNED NOT NULL');
    await q.query('ALTER TABLE inpatient_charges MODIFY admission_id int UNSIGNED NOT NULL');
    await q.query(`ALTER TABLE inpatient_billing_accounts
      DROP FOREIGN KEY fk_inpatient_billing_accounts_moved, DROP FOREIGN KEY fk_inpatient_billing_accounts_emergency,
      DROP INDEX uq_inpatient_billing_accounts_emergency, DROP COLUMN moved_to_account_id, DROP COLUMN emergency_case_id,
      MODIFY status enum('open','finalized') NOT NULL DEFAULT 'open', MODIFY admission_id int UNSIGNED NOT NULL`);
  }
}
