import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** One supplier invoice allocated on a payment voucher; linked to the supplier_invoice_payments row created at settlement. */
@Entity({ name: 'supplier_payment_voucher_lines' })
@Index('uq_supplier_payment_voucher_lines_invoice', ['voucherId', 'supplierInvoiceId'], { unique: true })
@Index('idx_supplier_payment_voucher_lines_invoice', ['supplierInvoiceId'])
@Index('uq_supplier_payment_voucher_lines_payment', ['supplierInvoicePaymentId'], { unique: true })
export class SupplierPaymentVoucherLine {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'voucher_id', type: 'int', unsigned: true }) voucherId!: number;
  @Column({ name: 'supplier_invoice_id', type: 'int', unsigned: true }) supplierInvoiceId!: number;
  @Column({ type: 'decimal', precision: 14, scale: 2 }) amount!: string;
  @Column({ name: 'supplier_invoice_payment_id', type: 'int', unsigned: true, nullable: true }) supplierInvoicePaymentId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
}
