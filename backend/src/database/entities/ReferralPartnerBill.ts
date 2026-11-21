import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type ReferralPartnerBillStatus = 'active' | 'cancelled' | 'refunded';

@Entity({ name: 'referral_partner_bills' })
@Index('uq_referral_partner_bills_number', ['billNumber'], { unique: true })
@Index('uq_referral_partner_bills_reference', ['referenceBookId', 'referenceNumber'], { unique: true })
export class ReferralPartnerBill {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'bill_number', type: 'varchar', length: 40 }) billNumber!: string;
  @Column({ name: 'partner_id', type: 'int', unsigned: true }) partnerId!: number;
  @Column({ name: 'reference_book_id', type: 'int', unsigned: true, nullable: true }) referenceBookId!: number | null;
  @Column({ name: 'reference_number', type: 'int', unsigned: true, nullable: true }) referenceNumber!: number | null;
  @Column({ name: 'patient_id', type: 'int', unsigned: true, nullable: true }) patientId!: number | null;
  @Column({ name: 'patient_name', type: 'varchar', length: 160 }) patientName!: string;
  @Column({ name: 'patient_phone', type: 'varchar', length: 30, nullable: true }) patientPhone!: string | null;
  @Column({ name: 'referring_doctor', type: 'varchar', length: 160, nullable: true }) referringDoctor!: string | null;
  @Column({ name: 'bill_date', type: 'date' }) billDate!: string;
  @Column({ name: 'gross_total', type: 'decimal', precision: 14, scale: 2 }) grossTotal!: string;
  @Column({ name: 'commission_percent', type: 'decimal', precision: 5, scale: 2 }) commissionPercent!: string;
  @Column({ name: 'commission_amount', type: 'decimal', precision: 14, scale: 2 }) commissionAmount!: string;
  @Column({ name: 'refunded_amount', type: 'decimal', precision: 14, scale: 2, default: 0 }) refundedAmount!: string;
  @Column({ type: 'enum', enum: ['active', 'cancelled', 'refunded'], default: 'active' }) status!: ReferralPartnerBillStatus;
  @Column({ name: 'payout_id', type: 'int', unsigned: true, nullable: true }) payoutId!: number | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ name: 'cancel_reason', type: 'varchar', length: 500, nullable: true }) cancelReason!: string | null;
  @Column({ name: 'cancelled_at', type: 'timestamp', precision: 6, nullable: true }) cancelledAt!: Date | null;
  @Column({ name: 'cancelled_by_user_id', type: 'int', unsigned: true, nullable: true }) cancelledByUserId!: number | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
