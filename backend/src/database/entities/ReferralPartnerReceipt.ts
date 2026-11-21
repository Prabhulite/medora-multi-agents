import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

export type ReferralReceiptKind = 'deposit' | 'credit_note' | 'debit_note' | 'payment_to_partner';

@Entity({ name: 'referral_partner_receipts' })
@Index('uq_referral_partner_receipts_number', ['receiptNumber'], { unique: true })
export class ReferralPartnerReceipt {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'receipt_number', type: 'varchar', length: 40 }) receiptNumber!: string;
  @Column({ name: 'partner_id', type: 'int', unsigned: true }) partnerId!: number;
  @Column({ type: 'enum', enum: ['deposit', 'credit_note', 'debit_note', 'payment_to_partner'] }) kind!: ReferralReceiptKind;
  @Column({ name: 'receipt_date', type: 'date' }) receiptDate!: string;
  @Column({ type: 'decimal', precision: 14, scale: 2 }) amount!: string;
  @Column({ name: 'payment_method', type: 'varchar', length: 20, nullable: true }) paymentMethod!: string | null;
  @Column({ type: 'varchar', length: 80, nullable: true }) reference!: string | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) reason!: string | null;
  @Column({ type: 'enum', enum: ['active', 'cancelled'], default: 'active' }) status!: 'active' | 'cancelled';
  @Column({ name: 'cancel_reason', type: 'varchar', length: 500, nullable: true }) cancelReason!: string | null;
  @Column({ name: 'cancelled_at', type: 'timestamp', precision: 6, nullable: true }) cancelledAt!: Date | null;
  @Column({ name: 'cancelled_by_user_id', type: 'int', unsigned: true, nullable: true }) cancelledByUserId!: number | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
}
