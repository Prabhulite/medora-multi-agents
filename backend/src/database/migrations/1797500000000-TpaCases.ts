import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Insurance / TPA cashless cases: pre-authorisation → queries → approval → enhancements → final approval → settlement.
 * tpa_cases holds the running amounts and status; tpa_case_events is the timeline; tpa_case_documents the checklist.
 */
export class TpaCases1797500000000 implements MigrationInterface {
  name = 'TpaCases1797500000000';
  public async up(q: QueryRunner): Promise<void> {
    if (await q.hasTable('tpa_cases')) return;
    await q.query(`CREATE TABLE tpa_cases (
      id int UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      case_number varchar(40) NOT NULL,
      patient_id int UNSIGNED NOT NULL,
      admission_id int UNSIGNED NULL,
      company_id int UNSIGNED NOT NULL,
      coverage_id int UNSIGNED NULL,
      tpa_name varchar(160) NULL,
      policy_number varchar(120) NOT NULL,
      member_number varchar(80) NULL,
      payer_reference varchar(120) NULL,
      diagnosis varchar(500) NOT NULL,
      planned_treatment varchar(500) NULL,
      estimated_amount decimal(14,2) NOT NULL DEFAULT 0,
      requested_amount decimal(14,2) NOT NULL DEFAULT 0,
      approved_amount decimal(14,2) NOT NULL DEFAULT 0,
      final_bill_amount decimal(14,2) NULL,
      final_approved_amount decimal(14,2) NULL,
      deductions decimal(14,2) NOT NULL DEFAULT 0,
      settled_amount decimal(14,2) NULL,
      settlement_reference varchar(120) NULL,
      status varchar(30) NOT NULL DEFAULT 'draft',
      awaiting_since timestamp NULL,
      submitted_at timestamp NULL,
      approved_at timestamp NULL,
      final_submitted_at timestamp NULL,
      final_approved_at timestamp NULL,
      settled_at timestamp NULL,
      created_by_id int UNSIGNED NULL,
      created_at timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      updated_at timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
      UNIQUE KEY uq_tpa_cases_number (case_number),
      INDEX idx_tpa_cases_status (status),
      INDEX idx_tpa_cases_patient (patient_id),
      INDEX idx_tpa_cases_admission (admission_id),
      INDEX idx_tpa_cases_company (company_id),
      CONSTRAINT fk_tpa_cases_patient FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE RESTRICT,
      CONSTRAINT fk_tpa_cases_admission FOREIGN KEY (admission_id) REFERENCES admissions(id) ON DELETE SET NULL,
      CONSTRAINT fk_tpa_cases_company FOREIGN KEY (company_id) REFERENCES credit_companies(id) ON DELETE RESTRICT,
      CONSTRAINT fk_tpa_cases_coverage FOREIGN KEY (coverage_id) REFERENCES credit_company_coverages(id) ON DELETE SET NULL,
      CONSTRAINT fk_tpa_cases_user FOREIGN KEY (created_by_id) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await q.query(`CREATE TABLE tpa_case_events (
      id int UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      case_id int UNSIGNED NOT NULL,
      event_type varchar(40) NOT NULL,
      from_status varchar(30) NULL,
      to_status varchar(30) NULL,
      amount decimal(14,2) NULL,
      note varchar(2000) NULL,
      user_id int UNSIGNED NULL,
      created_at timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      INDEX idx_tpa_events_case (case_id, created_at),
      CONSTRAINT fk_tpa_events_case FOREIGN KEY (case_id) REFERENCES tpa_cases(id) ON DELETE CASCADE,
      CONSTRAINT fk_tpa_events_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await q.query(`CREATE TABLE tpa_case_documents (
      id int UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      case_id int UNSIGNED NOT NULL,
      document_type varchar(40) NOT NULL,
      received tinyint NOT NULL DEFAULT 0,
      received_at timestamp NULL,
      note varchar(500) NULL,
      updated_by_id int UNSIGNED NULL,
      UNIQUE KEY uq_tpa_documents (case_id, document_type),
      CONSTRAINT fk_tpa_documents_case FOREIGN KEY (case_id) REFERENCES tpa_cases(id) ON DELETE CASCADE,
      CONSTRAINT fk_tpa_documents_user FOREIGN KEY (updated_by_id) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await q.query(`INSERT IGNORE INTO permissions (code,module,action,description) VALUES
      ('tpa.view','tpa','view','View insurance / TPA cashless cases and the receivables dashboard'),
      ('tpa.manage','tpa','manage','Create TPA cases, record pre-authorisation, queries, approvals, final bills and settlements')`);
    await q.query(`INSERT IGNORE INTO role_permissions (role_id,permission_id) SELECT r.id,p.id FROM roles r JOIN permissions p ON p.code IN ('tpa.view','tpa.manage') WHERE r.code IN ('finance_officer','hospital_manager','cashier','admissions_clerk')`);
    await q.query(`INSERT IGNORE INTO role_permissions (role_id,permission_id) SELECT r.id,p.id FROM roles r JOIN permissions p ON p.code = 'tpa.view' WHERE r.code IN ('front_desk')`);
  }
  public async down(q: QueryRunner): Promise<void> {
    await q.query("DELETE rp FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE p.code IN ('tpa.view','tpa.manage')");
    await q.query("DELETE FROM permissions WHERE code IN ('tpa.view','tpa.manage')");
    await q.query('DROP TABLE tpa_case_documents');
    await q.query('DROP TABLE tpa_case_events');
    await q.query('DROP TABLE tpa_cases');
  }
}
