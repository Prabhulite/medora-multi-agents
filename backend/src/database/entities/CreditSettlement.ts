import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type CreditSettlementMethod = 'cheque' | 'bank_transfer' | 'cash' | 'card' | 'other';

@Entity({ name: 'credit_settlements' })
@Index('uq_credit_settlements_receipt', ['receiptNumber'], { unique: true })
@Index('idx_credit_settlements_company_date', ['companyId', 'receivedOn'])
export class CreditSettlement {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'receipt_number', type: 'varchar', length: 40 }) receiptNumber!: string;
  @Column({ name: 'company_id', type: 'int', unsigned: true }) companyId!: number;
  @Column({ name: 'received_on', type: 'date' }) receivedOn!: string;
  @Column({ type: 'enum', enum: ['cheque', 'bank_transfer', 'cash', 'card', 'other'] }) method!: CreditSettlementMethod;
  @Column({ name: 'reference_number', type: 'varchar', length: 120, nullable: true }) referenceNumber!: string | null;
  @Column({ name: 'bank_name', type: 'varchar', length: 120, nullable: true }) bankName!: string | null;
  @Column({ name: 'cheque_date', type: 'date', nullable: true }) chequeDate!: string | null;
  @Column({ name: 'realized_at', type: 'timestamp', precision: 6, nullable: true }) realizedAt!: Date | null;
  @Column({ type: 'decimal', precision: 14, scale: 2 }) amount!: string;
  @Column({ type: 'enum', enum: ['active', 'cancelled'], default: 'active' }) status!: 'active' | 'cancelled';
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ name: 'cancel_reason', type: 'varchar', length: 500, nullable: true }) cancelReason!: string | null;
  @Column({ name: 'cancelled_by_user_id', type: 'int', unsigned: true, nullable: true }) cancelledByUserId!: number | null;
  @Column({ name: 'cancelled_at', type: 'timestamp', precision: 6, nullable: true }) cancelledAt!: Date | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
