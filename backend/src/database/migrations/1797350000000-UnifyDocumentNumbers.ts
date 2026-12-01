import type { MigrationInterface, QueryRunner } from 'typeorm';
import { convertDocumentNumbers, revertDocumentNumbers } from '../number-format.js';

/** Converts numbers created before the current format (see number-format.ts). Reversible from the change log. */
export class UnifyDocumentNumbers1797350000000 implements MigrationInterface {
  name = 'UnifyDocumentNumbers1797350000000';
  public async up(q: QueryRunner): Promise<void> { await convertDocumentNumbers(q); }
  public async down(q: QueryRunner): Promise<void> {
    await revertDocumentNumbers(q);
    await q.query('DROP TABLE IF EXISTS `number_format_changes`');
  }
}
