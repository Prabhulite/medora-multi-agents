import type { MigrationInterface, QueryRunner } from 'typeorm';

const PERMISSIONS = ['certificates.view', 'certificates.issue', 'certificates.manage_templates'];
const inList = PERMISSIONS.map((p) => `'${p}'`).join(',');
const TYPE_ENUM = `enum('sick_leave','fitness','medical_report','referral_letter','death','birth_notification','other')`;

const SEED_TEMPLATES: Array<[string, string, string, string, string]> = [
  ['SICK_LEAVE', 'Sick leave certificate', 'sick_leave', 'Medical certificate recommending rest for a period',
    'This is to certify that {{patient.name}}, aged {{patient.age}} ({{patient.gender}}), MRD No. {{patient.mrd}}, was examined by me and is suffering from {{diagnosis}}.\n\n'
    + 'He/She has been advised rest for {{days}} day(s) from {{fromDate}} to {{toDate}} (both days inclusive).\n\n{{remarks}}'],
  ['FITNESS', 'Fitness certificate', 'fitness', 'Certifies the patient fit to resume duty',
    'This is to certify that I have examined {{patient.name}}, aged {{patient.age}} ({{patient.gender}}), MRD No. {{patient.mrd}}, on {{date}}, '
    + 'and found him/her medically fit to resume normal duties with effect from {{fromDate}}.\n\n{{remarks}}'],
  ['MEDICAL_REPORT', 'Medical report', 'medical_report', 'General medical report for the patient',
    'Patient: {{patient.name}}\nAge / Gender: {{patient.age}} / {{patient.gender}}\nMRD No.: {{patient.mrd}}\nDate: {{date}}\n\n'
    + 'Diagnosis: {{diagnosis}}\n\nClinical summary:\n{{remarks}}'],
];

export class MedicalCertificates1797000000000 implements MigrationInterface {
  name = 'MedicalCertificates1797000000000';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`INSERT IGNORE INTO permissions (code,module,action,description) VALUES ('certificates.view','certificates','view','View and reprint medical certificates'),('certificates.issue','certificates','issue','Issue and revoke medical certificates'),('certificates.manage_templates','certificates','manage_templates','Manage clinical document templates')`);
    await q.query(`INSERT IGNORE INTO role_permissions (role_id,permission_id) SELECT r.id,p.id FROM roles r JOIN permissions p ON p.code IN ('certificates.view','certificates.issue') WHERE r.code IN ('physician','emergency_physician')`);
    await q.query(`INSERT IGNORE INTO role_permissions (role_id,permission_id) SELECT r.id,p.id FROM roles r JOIN permissions p ON p.code IN ('certificates.view','certificates.manage_templates') WHERE r.code IN ('medical_records_officer','hospital_manager')`);
    await q.query(`INSERT IGNORE INTO role_permissions (role_id,permission_id) SELECT r.id,p.id FROM roles r JOIN permissions p ON p.code = 'certificates.view' WHERE r.code IN ('front_desk','quality_auditor')`);
    await q.query(`CREATE TABLE medical_certificate_templates (id int UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, code varchar(40) NOT NULL, name varchar(160) NOT NULL, certificate_type ${TYPE_ENUM} NOT NULL, description varchar(255) NULL, body text NOT NULL, is_active tinyint(1) NOT NULL DEFAULT 1, created_by_user_id int UNSIGNED NULL, updated_by_user_id int UNSIGNED NULL, created_at timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), updated_at timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), UNIQUE KEY uq_medical_certificate_templates_code (code), INDEX idx_medical_certificate_templates_type (certificate_type,is_active), CONSTRAINT fk_mct_created_by FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL, CONSTRAINT fk_mct_updated_by FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE SET NULL) ENGINE=InnoDB`);
    await q.query(`CREATE TABLE medical_certificates (id int UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, certificate_number varchar(40) NOT NULL, patient_id int UNSIGNED NOT NULL, doctor_id int UNSIGNED NOT NULL, encounter_id int UNSIGNED NULL, admission_id int UNSIGNED NULL, template_id int UNSIGNED NOT NULL, certificate_type ${TYPE_ENUM} NOT NULL, title varchar(160) NOT NULL, issue_date date NOT NULL, from_date date NULL, to_date date NULL, days int UNSIGNED NULL, diagnosis varchar(255) NULL, remarks varchar(2000) NULL, rendered_html mediumtext NOT NULL, status enum('issued','revoked') NOT NULL DEFAULT 'issued', revoke_reason varchar(500) NULL, revoked_by_user_id int UNSIGNED NULL, revoked_at timestamp(6) NULL, print_count int UNSIGNED NOT NULL DEFAULT 0, last_printed_at timestamp(6) NULL, last_printed_by_user_id int UNSIGNED NULL, issued_by_user_id int UNSIGNED NULL, created_at timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), updated_at timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6), UNIQUE KEY uq_medical_certificates_number (certificate_number), INDEX idx_medical_certificates_patient (patient_id,issue_date), INDEX idx_medical_certificates_doctor (doctor_id,issue_date), INDEX idx_medical_certificates_status (status,issue_date), CONSTRAINT fk_medical_certificates_patient FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE RESTRICT, CONSTRAINT fk_medical_certificates_doctor FOREIGN KEY (doctor_id) REFERENCES doctor_master(id) ON DELETE RESTRICT, CONSTRAINT fk_medical_certificates_encounter FOREIGN KEY (encounter_id) REFERENCES clinical_encounters(id) ON DELETE SET NULL, CONSTRAINT fk_medical_certificates_admission FOREIGN KEY (admission_id) REFERENCES admissions(id) ON DELETE SET NULL, CONSTRAINT fk_medical_certificates_template FOREIGN KEY (template_id) REFERENCES medical_certificate_templates(id) ON DELETE RESTRICT, CONSTRAINT fk_medical_certificates_revoked_by FOREIGN KEY (revoked_by_user_id) REFERENCES users(id) ON DELETE SET NULL, CONSTRAINT fk_medical_certificates_printed_by FOREIGN KEY (last_printed_by_user_id) REFERENCES users(id) ON DELETE SET NULL, CONSTRAINT fk_medical_certificates_issued_by FOREIGN KEY (issued_by_user_id) REFERENCES users(id) ON DELETE SET NULL) ENGINE=InnoDB`);
    for (const [code, name, type, description, body] of SEED_TEMPLATES) {
      await q.query('INSERT INTO medical_certificate_templates (code,name,certificate_type,description,body,is_active) VALUES (?,?,?,?,?,1)', [code, name, type, description, body]);
    }
  }
  async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE medical_certificates');
    await q.query('DROP TABLE medical_certificate_templates');
    await q.query(`DELETE FROM number_sequences WHERE sequence_key = 'MEDCERT'`);
    await q.query(`DELETE rp FROM role_permissions rp JOIN permissions p ON p.id=rp.permission_id WHERE p.code IN (${inList})`);
    await q.query(`DELETE FROM permissions WHERE code IN (${inList})`);
  }
}
