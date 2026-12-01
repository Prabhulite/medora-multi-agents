import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * GST % per price-list item, lab test, imaging type and room rate, and on every bill line. Prices stay GST-inclusive:
 * a line of 100 at 18% prints as 84.75 + 15.25 GST. Empty / 0 = exempt (healthcare services are exempt from GST).
 */
const TABLES = ['charge_master', 'laboratory_tests', 'radiology_modalities', 'inpatient_room_tariffs', 'invoice_items', 'inpatient_charges'];
export class GstRates1797400000000 implements MigrationInterface {
  name = 'GstRates1797400000000';
  public async up(q: QueryRunner): Promise<void> {
    for (const t of TABLES) await q.query(`ALTER TABLE \`${t}\` ADD \`gst_rate\` decimal(5,2) NULL`);
  }
  public async down(q: QueryRunner): Promise<void> {
    for (const t of TABLES) await q.query(`ALTER TABLE \`${t}\` DROP COLUMN \`gst_rate\``);
  }
}
