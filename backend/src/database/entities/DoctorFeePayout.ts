import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type DoctorFeePayoutStatus = 'paid' | 'cancelled';

@Entity({ name: 'doctor_fee_payouts' })
@Index('uq_doctor_fee_payouts_number', ['payoutNumber'], { unique: true })
@Index('idx_doctor_fee_payouts_doctor_date', ['doctorId', 'payoutDate'])
export class DoctorFeePayout {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'payout_number', type: 'varchar', length: 30 }) payoutNumber!: string;
  @Column({ name: 'doctor_id', type: 'int', unsigned: true }) doctorId!: number;
  @Column({ name: 'payout_date', type: 'date' }) payoutDate!: string;
  @Column({ name: 'total_amount', type: 'decimal', precision: 14, scale: 2 }) totalAmount!: string;
  @Column({ name: 'payment_method', type: 'varchar', length: 30 }) paymentMethod!: string;
  @Column({ name: 'payment_reference', type: 'varchar', length: 80, nullable: true }) paymentReference!: string | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ type: 'enum', enum: ['paid', 'cancelled'], default: 'paid' }) status!: DoctorFeePayoutStatus;
  @Column({ name: 'cancel_reason', type: 'varchar', length: 500, nullable: true }) cancelReason!: string | null;
  @Column({ name: 'cancelled_by_user_id', type: 'int', unsigned: true, nullable: true }) cancelledByUserId!: number | null;
  @Column({ name: 'cancelled_at', type: 'timestamp', nullable: true }) cancelledAt!: Date | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
