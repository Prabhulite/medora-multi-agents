import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'inpatient_advances' })
@Index('uq_inpatient_advances_receipt', ['receiptNumber'], { unique: true })
export class InpatientAdvance {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'account_id', type: 'int', unsigned: true }) accountId!: number;
  @Column({ name: 'admission_id', type: 'int', unsigned: true, nullable: true }) admissionId!: number | null;
  @Column({ name: 'receipt_number', type: 'varchar', length: 40 }) receiptNumber!: string;
  @Column({ type: 'decimal', precision: 14, scale: 2 }) amount!: string;
  @Column({ type: 'varchar', length: 30 }) method!: string;
  @Column({ type: 'varchar', length: 120, nullable: true }) reference!: string | null;
  @Column({ type: 'enum', enum: ['active', 'cancelled'], default: 'active' }) status!: 'active' | 'cancelled';
  @Column({ name: 'received_by_user_id', type: 'int', unsigned: true, nullable: true }) receivedByUserId!: number | null;
  @CreateDateColumn({ name: 'received_at', type: 'timestamp', precision: 6 }) receivedAt!: Date;
  @Column({ name: 'applied_payment_id', type: 'int', unsigned: true, nullable: true }) appliedPaymentId!: number | null;
  @Column({ name: 'applied_amount', type: 'decimal', precision: 14, scale: 2, default: 0 }) appliedAmount!: string;
  @Column({ name: 'cancel_reason', type: 'varchar', length: 500, nullable: true }) cancelReason!: string | null;
  @Column({ name: 'cancelled_by_user_id', type: 'int', unsigned: true, nullable: true }) cancelledByUserId!: number | null;
  @Column({ name: 'cancelled_at', type: 'timestamp', precision: 6, nullable: true }) cancelledAt!: Date | null;
}
