import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Structured discharge sections (presenting complaints, course in hospital, procedures, condition at discharge,
 * advice, review date) kept together as JSON on the admission, for a complete printed discharge summary.
 */
export class DischargeDetails1797340000000 implements MigrationInterface {
  name = 'DischargeDetails1797340000000';
  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `admissions` ADD `discharge_details` json NULL');
  }
  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `admissions` DROP COLUMN `discharge_details`');
  }
}
