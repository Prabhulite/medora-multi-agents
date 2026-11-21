import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'membership_renewals' })
@Index('idx_membership_renewals_membership', ['membershipId'])
export class MembershipRenewal {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'membership_id', type: 'int', unsigned: true }) membershipId!: number;
  @Column({ name: 'previous_end_date', type: 'date' }) previousEndDate!: string;
  @Column({ name: 'new_start_date', type: 'date' }) newStartDate!: string;
  @Column({ name: 'new_end_date', type: 'date' }) newEndDate!: string;
  @Column({ name: 'fee_amount', type: 'decimal', precision: 14, scale: 2, default: 0 }) feeAmount!: string;
  @Column({ name: 'fee_reference', type: 'varchar', length: 80, nullable: true }) feeReference!: string | null;
  @Column({ name: 'renewed_by_user_id', type: 'int', unsigned: true, nullable: true }) renewedByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
}
