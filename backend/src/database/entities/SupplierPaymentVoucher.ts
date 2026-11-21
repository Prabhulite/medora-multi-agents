import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type SupplierPaymentVoucherStatus = 'draft' | 'approved' | 'settled' | 'rejected' | 'cancelled';
export type SupplierPaymentMethod = 'cash' | 'cheque' | 'bank_transfer';

/** Payment voucher prepared against one supplier's invoices; settles into supplier_invoice_payments. */
@Entity({ name: 'supplier_payment_vouchers' })
@Index('uq_supplier_payment_vouchers_number', ['voucherNumber'], { unique: true })
@Index('idx_supplier_payment_vouchers_status', ['status', 'voucherDate'])
@Index('idx_supplier_payment_vouchers_supplier', ['supplierId'])
export class SupplierPaymentVoucher {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'voucher_number', type: 'varchar', length: 40 }) voucherNumber!: string;
  @Column({ name: 'supplier_id', type: 'int', unsigned: true }) supplierId!: number;
  @Column({ name: 'voucher_date', type: 'date' }) voucherDate!: string;
  @Column({ type: 'enum', enum: ['draft', 'approved', 'settled', 'rejected', 'cancelled'], default: 'draft' }) status!: SupplierPaymentVoucherStatus;
  @Column({ name: 'payment_method', type: 'enum', enum: ['cash', 'cheque', 'bank_transfer'] }) paymentMethod!: SupplierPaymentMethod;
  @Column({ name: 'cheque_number', type: 'varchar', length: 40, nullable: true }) chequeNumber!: string | null;
  @Column({ name: 'cheque_date', type: 'date', nullable: true }) chequeDate!: string | null;
  @Column({ name: 'bank_name', type: 'varchar', length: 120, nullable: true }) bankName!: string | null;
  @Column({ name: 'bank_reference', type: 'varchar', length: 120, nullable: true }) bankReference!: string | null;
  @Column({ name: 'payee_name', type: 'varchar', length: 180, nullable: true }) payeeName!: string | null;
  @Column({ name: 'ac_payee_only', type: 'boolean', default: true }) acPayeeOnly!: boolean;
  @Column({ name: 'total_amount', type: 'decimal', precision: 14, scale: 2 }) totalAmount!: string;
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ name: 'prepared_by_user_id', type: 'int', unsigned: true, nullable: true }) preparedByUserId!: number | null;
  @Column({ name: 'approved_by_user_id', type: 'int', unsigned: true, nullable: true }) approvedByUserId!: number | null;
  @Column({ name: 'approved_at', type: 'timestamp', precision: 6, nullable: true }) approvedAt!: Date | null;
  @Column({ name: 'approval_comments', type: 'varchar', length: 500, nullable: true }) approvalComments!: string | null;
  @Column({ name: 'rejected_by_user_id', type: 'int', unsigned: true, nullable: true }) rejectedByUserId!: number | null;
  @Column({ name: 'rejected_at', type: 'timestamp', precision: 6, nullable: true }) rejectedAt!: Date | null;
  @Column({ name: 'rejection_reason', type: 'varchar', length: 500, nullable: true }) rejectionReason!: string | null;
  @Column({ name: 'settled_by_user_id', type: 'int', unsigned: true, nullable: true }) settledByUserId!: number | null;
  @Column({ name: 'settled_at', type: 'timestamp', precision: 6, nullable: true }) settledAt!: Date | null;
  @Column({ name: 'paid_on', type: 'date', nullable: true }) paidOn!: string | null;
  @Column({ name: 'settlement_comments', type: 'varchar', length: 500, nullable: true }) settlementComments!: string | null;
  @Column({ name: 'cancelled_by_user_id', type: 'int', unsigned: true, nullable: true }) cancelledByUserId!: number | null;
  @Column({ name: 'cancelled_at', type: 'timestamp', precision: 6, nullable: true }) cancelledAt!: Date | null;
  @Column({ name: 'cancellation_reason', type: 'varchar', length: 500, nullable: true }) cancellationReason!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
