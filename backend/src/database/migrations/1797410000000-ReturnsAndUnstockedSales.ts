import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 1. Returns on a bill: the patient returns items (or did not use them). The bill total goes down by the returned
 *    lines, any money paid beyond the new total is refunded (recorded in `refunds`), and returned pharmacy stock goes
 *    back to its batch.
 * 2. Pharmacy "sold without stock": the shelf has a medicine the system shows as out of stock. It is billed at a typed
 *    rate without touching stock and listed here until pharmacy corrects the stock.
 * Additive only: no existing table or row is changed.
 */
export class ReturnsAndUnstockedSales1797410000000 implements MigrationInterface {
  name = 'ReturnsAndUnstockedSales1797410000000';
  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE \`invoice_returns\` (
      \`id\` int unsigned NOT NULL AUTO_INCREMENT,
      \`invoice_id\` int unsigned NOT NULL,
      \`return_number\` varchar(40) NOT NULL,
      \`amount\` decimal(12,2) NOT NULL,
      \`refunded_amount\` decimal(12,2) NOT NULL DEFAULT 0,
      \`method\` varchar(30) NULL,
      \`reference_number\` varchar(120) NULL,
      \`reason\` varchar(500) NOT NULL,
      \`created_by_id\` int unsigned NULL,
      \`created_at\` timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      PRIMARY KEY (\`id\`),
      UNIQUE KEY \`UQ_invoice_returns_number\` (\`return_number\`),
      KEY \`IDX_invoice_returns_invoice\` (\`invoice_id\`),
      CONSTRAINT \`FK_invoice_returns_invoice\` FOREIGN KEY (\`invoice_id\`) REFERENCES \`invoices\` (\`id\`) ON DELETE RESTRICT,
      CONSTRAINT \`FK_invoice_returns_user\` FOREIGN KEY (\`created_by_id\`) REFERENCES \`users\` (\`id\`) ON DELETE SET NULL
    ) ENGINE=InnoDB`);
    await q.query(`CREATE TABLE \`invoice_return_lines\` (
      \`id\` int unsigned NOT NULL AUTO_INCREMENT,
      \`return_id\` int unsigned NOT NULL,
      \`invoice_item_id\` int unsigned NOT NULL,
      \`description\` varchar(255) NOT NULL,
      \`quantity\` decimal(10,2) NOT NULL,
      \`unit_price\` decimal(12,2) NOT NULL,
      \`amount\` decimal(12,2) NOT NULL,
      \`restocked_batch_id\` int unsigned NULL,
      PRIMARY KEY (\`id\`),
      KEY \`IDX_invoice_return_lines_item\` (\`invoice_item_id\`),
      CONSTRAINT \`FK_invoice_return_lines_return\` FOREIGN KEY (\`return_id\`) REFERENCES \`invoice_returns\` (\`id\`) ON DELETE CASCADE,
      CONSTRAINT \`FK_invoice_return_lines_item\` FOREIGN KEY (\`invoice_item_id\`) REFERENCES \`invoice_items\` (\`id\`) ON DELETE RESTRICT
    ) ENGINE=InnoDB`);
    await q.query(`CREATE TABLE \`pharmacy_unstocked_sales\` (
      \`id\` int unsigned NOT NULL AUTO_INCREMENT,
      \`prescription_id\` int unsigned NOT NULL,
      \`patient_id\` int unsigned NOT NULL,
      \`medication_id\` int unsigned NOT NULL,
      \`quantity\` int unsigned NOT NULL,
      \`unit_price\` decimal(12,2) NOT NULL,
      \`invoice_id\` int unsigned NULL,
      \`invoice_number\` varchar(40) NULL,
      \`created_by_id\` int unsigned NULL,
      \`created_at\` timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      \`resolved_at\` timestamp(6) NULL,
      \`resolved_by_id\` int unsigned NULL,
      \`resolution_note\` varchar(500) NULL,
      PRIMARY KEY (\`id\`),
      KEY \`IDX_unstocked_prescription\` (\`prescription_id\`),
      KEY \`IDX_unstocked_open\` (\`resolved_at\`),
      CONSTRAINT \`FK_unstocked_prescription\` FOREIGN KEY (\`prescription_id\`) REFERENCES \`prescriptions\` (\`id\`) ON DELETE RESTRICT,
      CONSTRAINT \`FK_unstocked_medication\` FOREIGN KEY (\`medication_id\`) REFERENCES \`medications\` (\`id\`) ON DELETE RESTRICT,
      CONSTRAINT \`FK_unstocked_invoice\` FOREIGN KEY (\`invoice_id\`) REFERENCES \`invoices\` (\`id\`) ON DELETE SET NULL
    ) ENGINE=InnoDB`);
  }
  public async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE `pharmacy_unstocked_sales`');
    await q.query('DROP TABLE `invoice_return_lines`');
    await q.query('DROP TABLE `invoice_returns`');
  }
}
