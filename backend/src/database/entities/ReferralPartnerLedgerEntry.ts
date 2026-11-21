import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

export type ReferralLedgerEntryType = 'bill' | 'deposit' | 'credit_note' | 'debit_note' | 'refund' | 'payment_to_partner' | 'cancellation' | 'commission';

/** Partner account ledger. Balance = SUM(debit - credit); positive means the partner owes the hospital. */
@Entity({ name: 'referral_partner_ledger' })
@Index('idx_referral_partner_ledger_partner_date', ['partnerId', 'entryDate', 'id'])
export class ReferralPartnerLedgerEntry {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'partner_id', type: 'int', unsigned: true }) partnerId!: number;
  @Column({ name: 'entry_type', type: 'enum', enum: ['bill', 'deposit', 'credit_note', 'debit_note', 'refund', 'payment_to_partner', 'cancellation', 'commission'] }) entryType!: ReferralLedgerEntryType;
  @Column({ name: 'entry_date', type: 'date' }) entryDate!: string;
  @Column({ type: 'decimal', precision: 14, scale: 2, default: 0 }) debit!: string;
  @Column({ type: 'decimal', precision: 14, scale: 2, default: 0 }) credit!: string;
  @Column({ name: 'bill_id', type: 'int', unsigned: true, nullable: true }) billId!: number | null;
  @Column({ name: 'receipt_id', type: 'int', unsigned: true, nullable: true }) receiptId!: number | null;
  @Column({ name: 'payout_id', type: 'int', unsigned: true, nullable: true }) payoutId!: number | null;
  @Column({ name: 'document_number', type: 'varchar', length: 40 }) documentNumber!: string;
  @Column({ type: 'varchar', length: 255 }) description!: string;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
}
