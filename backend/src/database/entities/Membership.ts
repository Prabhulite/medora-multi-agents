import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type MembershipStatus = 'active' | 'expired' | 'cancelled';

@Entity({ name: 'memberships' })
@Index('uq_memberships_number', ['membershipNumber'], { unique: true })
export class Membership {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'membership_number', type: 'varchar', length: 40 }) membershipNumber!: string;
  @Column({ name: 'scheme_id', type: 'int', unsigned: true }) schemeId!: number;
  @Column({ name: 'primary_patient_id', type: 'int', unsigned: true }) primaryPatientId!: number;
  @Column({ name: 'corporate_name', type: 'varchar', length: 160, nullable: true }) corporateName!: string | null;
  @Column({ name: 'start_date', type: 'date' }) startDate!: string;
  @Column({ name: 'end_date', type: 'date' }) endDate!: string;
  @Column({ type: 'enum', enum: ['active', 'expired', 'cancelled'], default: 'active' }) status!: MembershipStatus;
  @Column({ name: 'fee_amount', type: 'decimal', precision: 14, scale: 2, default: 0 }) feeAmount!: string;
  @Column({ name: 'fee_reference', type: 'varchar', length: 80, nullable: true }) feeReference!: string | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ name: 'cancel_reason', type: 'varchar', length: 500, nullable: true }) cancelReason!: string | null;
  @Column({ name: 'cancelled_by_user_id', type: 'int', unsigned: true, nullable: true }) cancelledByUserId!: number | null;
  @Column({ name: 'cancelled_at', type: 'timestamp', precision: 6, nullable: true }) cancelledAt!: Date | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
