import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Reception-to-doctor OP workflow:
 *  - vitals and chief complaint captured at reception on the OP visit, and when the doctor finished seeing the patient;
 *  - one OP prescription record (header) per consultation, grouping the existing per-medicine prescription rows
 *    so the whole prescription saves, prints and dispenses as one unit;
 *  - a hospital profile for VRSI when none has been set up yet (never overwrites an existing profile).
 * Additive only: no existing column or row is changed or removed.
 */
export class OpConsultationWorkflow1797300000000 implements MigrationInterface {
  name = 'OpConsultationWorkflow1797300000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE patient_visits
      ADD COLUMN chief_complaint VARCHAR(500) NULL,
      ADD COLUMN bp_systolic SMALLINT UNSIGNED NULL,
      ADD COLUMN bp_diastolic SMALLINT UNSIGNED NULL,
      ADD COLUMN pulse_rate SMALLINT UNSIGNED NULL,
      ADD COLUMN temperature_f DECIMAL(4,1) NULL,
      ADD COLUMN spo2 TINYINT UNSIGNED NULL,
      ADD COLUMN respiratory_rate SMALLINT UNSIGNED NULL,
      ADD COLUMN weight_kg DECIMAL(5,2) NULL,
      ADD COLUMN height_cm DECIMAL(5,1) NULL,
      ADD COLUMN blood_sugar_mg_dl SMALLINT UNSIGNED NULL,
      ADD COLUMN vitals_recorded_at TIMESTAMP NULL,
      ADD COLUMN vitals_recorded_by_id INT UNSIGNED NULL,
      ADD COLUMN consultation_completed_at TIMESTAMP NULL,
      ADD CONSTRAINT FK_patient_visits_vitals_by FOREIGN KEY (vitals_recorded_by_id) REFERENCES users(id) ON DELETE SET NULL`);
    await q.query('CREATE INDEX IDX_patient_visits_doctor_day ON patient_visits (doctor_id, visit_at)');

    await q.query(`CREATE TABLE op_prescriptions (
      id INT UNSIGNED NOT NULL AUTO_INCREMENT,
      rx_number VARCHAR(30) NOT NULL,
      patient_id INT UNSIGNED NOT NULL,
      visit_id INT UNSIGNED NULL,
      doctor_id INT UNSIGNED NULL,
      chief_complaint VARCHAR(500) NULL,
      diagnosis VARCHAR(500) NOT NULL,
      examination_notes TEXT NULL,
      investigations VARCHAR(1000) NULL,
      advice TEXT NULL,
      follow_up_date DATE NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'active',
      print_count INT UNSIGNED NOT NULL DEFAULT 0,
      created_by_id INT UNSIGNED NULL,
      created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
      PRIMARY KEY (id),
      UNIQUE KEY UQ_op_prescriptions_rx_number (rx_number),
      KEY IDX_op_prescriptions_patient (patient_id, created_at),
      KEY IDX_op_prescriptions_visit (visit_id),
      KEY IDX_op_prescriptions_doctor_day (doctor_id, created_at),
      CONSTRAINT FK_op_prescriptions_patient FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE,
      CONSTRAINT FK_op_prescriptions_visit FOREIGN KEY (visit_id) REFERENCES patient_visits(id) ON DELETE SET NULL,
      CONSTRAINT FK_op_prescriptions_doctor FOREIGN KEY (doctor_id) REFERENCES doctor_master(id) ON DELETE SET NULL,
      CONSTRAINT FK_op_prescriptions_created_by FOREIGN KEY (created_by_id) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

    await q.query(`ALTER TABLE prescriptions
      ADD COLUMN op_prescription_id INT UNSIGNED NULL,
      ADD KEY IDX_prescriptions_op_prescription (op_prescription_id),
      ADD CONSTRAINT FK_prescriptions_op_prescription FOREIGN KEY (op_prescription_id) REFERENCES op_prescriptions(id) ON DELETE SET NULL`);

    await q.query(`INSERT INTO hospital_profiles (hospital_name, hospital_code, hospital_type, country, currency, time_zone, date_format)
      SELECT 'VRSI', 'VRSI', 'Hospital', 'India', 'INR', 'Asia/Kolkata', 'DD-MM-YYYY' FROM DUAL
      WHERE NOT EXISTS (SELECT 1 FROM hospital_profiles)`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE prescriptions DROP FOREIGN KEY FK_prescriptions_op_prescription');
    await q.query('ALTER TABLE prescriptions DROP KEY IDX_prescriptions_op_prescription, DROP COLUMN op_prescription_id');
    await q.query('DROP TABLE IF EXISTS op_prescriptions');
    await q.query('DROP INDEX IDX_patient_visits_doctor_day ON patient_visits');
    await q.query('ALTER TABLE patient_visits DROP FOREIGN KEY FK_patient_visits_vitals_by');
    await q.query(`ALTER TABLE patient_visits
      DROP COLUMN chief_complaint, DROP COLUMN bp_systolic, DROP COLUMN bp_diastolic, DROP COLUMN pulse_rate,
      DROP COLUMN temperature_f, DROP COLUMN spo2, DROP COLUMN respiratory_rate, DROP COLUMN weight_kg, DROP COLUMN height_cm,
      DROP COLUMN blood_sugar_mg_dl, DROP COLUMN vitals_recorded_at, DROP COLUMN vitals_recorded_by_id, DROP COLUMN consultation_completed_at`);
    // The VRSI hospital profile row is left in place: it may have been edited since and is the hospital's own data.
  }
}
