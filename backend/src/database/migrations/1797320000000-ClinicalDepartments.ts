import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Splits clinical specialities (Orthopaedics, Paediatrics, ...) from office departments (HR, Finance, IT, ...).
 * Patient-facing pickers such as OP check-in and appointments list only clinical departments.
 * Adds the specialities VRSI offers plus other common OPD ones. INSERT IGNORE keeps any department that already
 * exists. Departments that already have doctors are marked clinical so current doctors keep showing at check-in.
 */
const SPECIALITIES: Array<[code: string, name: string]> = [
  ['clin-general-medicine', 'General Medicine'],
  ['clin-general-surgery', 'General Surgery'],
  ['clin-orthopaedics', 'Orthopaedics'],
  ['clin-paediatrics', 'Paediatrics'],
  ['clin-obgyn', 'Obstetrics & Gynaecology'],
  ['clin-dermatology', 'Dermatology'],
  ['clin-ent', 'ENT'],
  ['clin-ophthalmology', 'Ophthalmology'],
  ['clin-cardiology', 'Cardiology'],
  ['clin-neurology', 'Neurology'],
  ['clin-neurosurgery', 'Neurosurgery'],
  ['clin-pulmonology', 'Pulmonology'],
  ['clin-nephrology', 'Nephrology'],
  ['clin-urology', 'Urology'],
  ['clin-surgical-gastro', 'Surgical Gastroenterology'],
  ['clin-surgical-oncology', 'Surgical Oncology'],
  ['clin-vascular-surgery', 'Vascular Surgery'],
  ['clin-dentistry', 'Dentistry'],
  ['clin-psychiatry', 'Psychiatry'],
  ['clin-diabetology', 'Diabetology'],
  ['clin-anaesthesiology', 'Anaesthesiology & Critical Care'],
  ['clin-emergency', 'Emergency & Trauma'],
  ['clin-physiotherapy', 'Physiotherapy'],
  ['clin-family-medicine', 'Family Medicine'],
];

export class ClinicalDepartments1797320000000 implements MigrationInterface {
  name = 'ClinicalDepartments1797320000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE `departments` ADD `is_clinical` tinyint NOT NULL DEFAULT 0');
    for (const [code, name] of SPECIALITIES) {
      await queryRunner.query('INSERT IGNORE INTO `departments` (`code`, `name`, `is_active`, `is_clinical`) VALUES (?, ?, 1, 1)', [code, name]);
    }
    await queryRunner.query(`UPDATE \`departments\` SET \`is_clinical\` = 1 WHERE \`name\` IN (${SPECIALITIES.map(() => '?').join(', ')})`, SPECIALITIES.map(([, name]) => name));
    await queryRunner.query('UPDATE `departments` SET `is_clinical` = 1 WHERE `id` IN (SELECT `department_id` FROM `doctor_master`)');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Remove only the specialities this migration added and nothing references; keep any in use.
    const rows: Array<{ id: number }> = await queryRunner.query("SELECT `id` FROM `departments` WHERE `code` LIKE 'clin-%' AND `id` NOT IN (SELECT `department_id` FROM `users` WHERE `department_id` IS NOT NULL) AND `id` NOT IN (SELECT `department_id` FROM `doctor_master`)");
    for (const { id } of rows) {
      try { await queryRunner.query('DELETE FROM `departments` WHERE `id` = ?', [id]); } catch { /* referenced: keep it */ }
    }
    await queryRunner.query('ALTER TABLE `departments` DROP COLUMN `is_clinical`');
  }
}
