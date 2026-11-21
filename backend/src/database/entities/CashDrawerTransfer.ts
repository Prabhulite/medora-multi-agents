import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import type { CashMethod } from './CashDrawer.js';

@Entity({ name: 'cash_drawer_transfers' })
@Index('uq_cash_drawer_transfers_no', ['transferNo'], { unique: true })
export class CashDrawerTransfer {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'transfer_no', type: 'varchar', length: 40 }) transferNo!: string;
  @Column({ name: 'from_drawer_id', type: 'int', unsigned: true }) fromDrawerId!: number;
  @Column({ name: 'to_drawer_id', type: 'int', unsigned: true }) toDrawerId!: number;
  @Column({ type: 'enum', enum: ['cash', 'cheque', 'card', 'slip'] }) method!: CashMethod;
  @Column({ type: 'decimal', precision: 14, scale: 2 }) amount!: string;
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ type: 'enum', enum: ['sent', 'received', 'cancelled'], default: 'sent' }) status!: 'sent' | 'received' | 'cancelled';
  @Column({ name: 'sent_by_user_id', type: 'int', unsigned: true, nullable: true }) sentByUserId!: number | null;
  @Column({ name: 'received_by_user_id', type: 'int', unsigned: true, nullable: true }) receivedByUserId!: number | null;
  @Column({ name: 'received_at', type: 'timestamp', precision: 6, nullable: true }) receivedAt!: Date | null;
  @Column({ name: 'cancelled_by_user_id', type: 'int', unsigned: true, nullable: true }) cancelledByUserId!: number | null;
  @Column({ name: 'cancelled_at', type: 'timestamp', precision: 6, nullable: true }) cancelledAt!: Date | null;
  @Column({ name: 'cancel_reason', type: 'varchar', length: 500, nullable: true }) cancelReason!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
}
