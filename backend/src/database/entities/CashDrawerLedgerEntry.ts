import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import type { CashMethod } from './CashDrawer.js';

@Entity({ name: 'cash_drawer_ledger' })
@Index('idx_cash_drawer_ledger_drawer_date', ['drawerId', 'createdAt'])
export class CashDrawerLedgerEntry {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'drawer_id', type: 'int', unsigned: true }) drawerId!: number;
  @Column({ type: 'enum', enum: ['cash', 'cheque', 'card', 'slip'] }) method!: CashMethod;
  /** Signed: positive = into drawer, negative = out of drawer. */
  @Column({ type: 'decimal', precision: 14, scale: 2 }) amount!: string;
  @Column({ name: 'balance_after', type: 'decimal', precision: 14, scale: 2 }) balanceAfter!: string;
  @Column({ name: 'source_type', type: 'varchar', length: 40 }) sourceType!: string;
  @Column({ name: 'source_id', type: 'int', unsigned: true, nullable: true }) sourceId!: number | null;
  @Column({ name: 'reference_no', type: 'varchar', length: 40, nullable: true }) referenceNo!: string | null;
  @Column({ type: 'varchar', length: 255, nullable: true }) narration!: string | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
}
