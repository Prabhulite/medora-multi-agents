import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import type { CashMethod } from './CashDrawer.js';

@Entity({ name: 'cash_drawer_adjustments' })
@Index('uq_cash_drawer_adjustments_no', ['adjustmentNo'], { unique: true })
export class CashDrawerAdjustment {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'adjustment_no', type: 'varchar', length: 40 }) adjustmentNo!: string;
  @Column({ name: 'drawer_id', type: 'int', unsigned: true }) drawerId!: number;
  @Column({ type: 'enum', enum: ['cash', 'cheque', 'card', 'slip'] }) method!: CashMethod;
  @Column({ name: 'balance_at_request', type: 'decimal', precision: 14, scale: 2 }) balanceAtRequest!: string;
  @Column({ name: 'new_balance', type: 'decimal', precision: 14, scale: 2 }) newBalance!: string;
  /** Signed delta applied on approval (newBalance - balanceAtRequest). */
  @Column({ type: 'decimal', precision: 14, scale: 2 }) amount!: string;
  @Column({ type: 'varchar', length: 500 }) reason!: string;
  @Column({ type: 'enum', enum: ['pending', 'approved', 'rejected'], default: 'pending' }) status!: 'pending' | 'approved' | 'rejected';
  @Column({ name: 'requested_by_user_id', type: 'int', unsigned: true, nullable: true }) requestedByUserId!: number | null;
  @Column({ name: 'decided_by_user_id', type: 'int', unsigned: true, nullable: true }) decidedByUserId!: number | null;
  @Column({ name: 'decided_at', type: 'timestamp', precision: 6, nullable: true }) decidedAt!: Date | null;
  @Column({ name: 'decision_note', type: 'varchar', length: 500, nullable: true }) decisionNote!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
}
