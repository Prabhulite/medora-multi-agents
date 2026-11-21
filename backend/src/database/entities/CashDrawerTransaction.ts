import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import type { CashMethod } from './CashDrawer.js';

export type CashTxnType = 'cash_in' | 'cash_out';
export type CashTxnStatus = 'completed' | 'cancel_requested' | 'cancelled';

@Entity({ name: 'cash_drawer_transactions' })
@Index('uq_cash_drawer_transactions_no', ['txnNo'], { unique: true })
export class CashDrawerTransaction {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'txn_no', type: 'varchar', length: 40 }) txnNo!: string;
  @Column({ name: 'drawer_id', type: 'int', unsigned: true }) drawerId!: number;
  @Column({ name: 'txn_type', type: 'enum', enum: ['cash_in', 'cash_out'] }) txnType!: CashTxnType;
  @Column({ type: 'enum', enum: ['cash', 'cheque', 'card', 'slip'] }) method!: CashMethod;
  @Column({ type: 'decimal', precision: 14, scale: 2 }) amount!: string;
  @Column({ type: 'varchar', length: 80 }) category!: string;
  @Column({ type: 'varchar', length: 500 }) reason!: string;
  @Column({ type: 'varchar', length: 160, nullable: true }) counterparty!: string | null;
  @Column({ type: 'enum', enum: ['completed', 'cancel_requested', 'cancelled'], default: 'completed' }) status!: CashTxnStatus;
  @Column({ name: 'cancel_reason', type: 'varchar', length: 500, nullable: true }) cancelReason!: string | null;
  @Column({ name: 'cancel_requested_by_user_id', type: 'int', unsigned: true, nullable: true }) cancelRequestedByUserId!: number | null;
  @Column({ name: 'cancel_requested_at', type: 'timestamp', precision: 6, nullable: true }) cancelRequestedAt!: Date | null;
  @Column({ name: 'cancelled_by_user_id', type: 'int', unsigned: true, nullable: true }) cancelledByUserId!: number | null;
  @Column({ name: 'cancelled_at', type: 'timestamp', precision: 6, nullable: true }) cancelledAt!: Date | null;
  @Column({ name: 'cancel_rejection_note', type: 'varchar', length: 500, nullable: true }) cancelRejectionNote!: string | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
}
