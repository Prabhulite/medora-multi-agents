import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type PettyCashStatus = 'requested' | 'approved' | 'rejected' | 'paid' | 'cancel_requested' | 'cancelled';

@Entity({ name: 'petty_cash_vouchers' })
@Index('uq_petty_cash_vouchers_no', ['voucherNo'], { unique: true })
export class PettyCashVoucher {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'voucher_no', type: 'varchar', length: 40 }) voucherNo!: string;
  @Column({ name: 'payee_name', type: 'varchar', length: 160 }) payeeName!: string;
  @Column({ name: 'payee_phone', type: 'varchar', length: 30, nullable: true }) payeePhone!: string | null;
  @Column({ name: 'department_id', type: 'int', unsigned: true, nullable: true }) departmentId!: number | null;
  @Column({ type: 'varchar', length: 80 }) category!: string;
  @Column({ type: 'varchar', length: 500 }) purpose!: string;
  @Column({ type: 'decimal', precision: 14, scale: 2 }) amount!: string;
  @Column({ type: 'enum', enum: ['requested', 'approved', 'rejected', 'paid', 'cancel_requested', 'cancelled'], default: 'requested' }) status!: PettyCashStatus;
  @Column({ name: 'requested_by_user_id', type: 'int', unsigned: true, nullable: true }) requestedByUserId!: number | null;
  @Column({ name: 'decided_by_user_id', type: 'int', unsigned: true, nullable: true }) decidedByUserId!: number | null;
  @Column({ name: 'decided_at', type: 'timestamp', precision: 6, nullable: true }) decidedAt!: Date | null;
  @Column({ name: 'decision_note', type: 'varchar', length: 500, nullable: true }) decisionNote!: string | null;
  @Column({ name: 'drawer_id', type: 'int', unsigned: true, nullable: true }) drawerId!: number | null;
  @Column({ name: 'paid_by_user_id', type: 'int', unsigned: true, nullable: true }) paidByUserId!: number | null;
  @Column({ name: 'paid_at', type: 'timestamp', precision: 6, nullable: true }) paidAt!: Date | null;
  @Column({ name: 'returned_amount', type: 'decimal', precision: 14, scale: 2, default: 0 }) returnedAmount!: string;
  @Column({ name: 'returned_by_user_id', type: 'int', unsigned: true, nullable: true }) returnedByUserId!: number | null;
  @Column({ name: 'returned_at', type: 'timestamp', precision: 6, nullable: true }) returnedAt!: Date | null;
  @Column({ name: 'return_note', type: 'varchar', length: 500, nullable: true }) returnNote!: string | null;
  @Column({ name: 'cancel_from_status', type: 'varchar', length: 20, nullable: true }) cancelFromStatus!: PettyCashStatus | null;
  @Column({ name: 'cancel_reason', type: 'varchar', length: 500, nullable: true }) cancelReason!: string | null;
  @Column({ name: 'cancel_requested_by_user_id', type: 'int', unsigned: true, nullable: true }) cancelRequestedByUserId!: number | null;
  @Column({ name: 'cancel_requested_at', type: 'timestamp', precision: 6, nullable: true }) cancelRequestedAt!: Date | null;
  @Column({ name: 'cancelled_by_user_id', type: 'int', unsigned: true, nullable: true }) cancelledByUserId!: number | null;
  @Column({ name: 'cancelled_at', type: 'timestamp', precision: 6, nullable: true }) cancelledAt!: Date | null;
  @Column({ name: 'cancel_rejection_note', type: 'varchar', length: 500, nullable: true }) cancelRejectionNote!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
