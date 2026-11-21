import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

export type ReferralPayoutMode = 'cash' | 'bank_transfer' | 'cheque' | 'adjust_balance';

@Entity({ name: 'referral_commission_payouts' })
@Index('uq_referral_commission_payouts_number', ['payoutNumber'], { unique: true })
export class ReferralCommissionPayout {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'payout_number', type: 'varchar', length: 40 }) payoutNumber!: string;
  @Column({ name: 'partner_id', type: 'int', unsigned: true }) partnerId!: number;
  @Column({ name: 'payout_date', type: 'date' }) payoutDate!: string;
  @Column({ name: 'period_to', type: 'date' }) periodTo!: string;
  @Column({ type: 'decimal', precision: 14, scale: 2 }) amount!: string;
  @Column({ name: 'bill_count', type: 'int', unsigned: true }) billCount!: number;
  @Column({ name: 'settlement_mode', type: 'enum', enum: ['cash', 'bank_transfer', 'cheque', 'adjust_balance'] }) settlementMode!: ReferralPayoutMode;
  @Column({ type: 'varchar', length: 80, nullable: true }) reference!: string | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
}
