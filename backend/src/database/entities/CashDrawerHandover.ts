import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'cash_drawer_handovers' })
@Index('uq_cash_drawer_handovers_no', ['handoverNo'], { unique: true })
export class CashDrawerHandover {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'handover_no', type: 'varchar', length: 40 }) handoverNo!: string;
  @Column({ name: 'drawer_id', type: 'int', unsigned: true }) drawerId!: number;
  @Column({ name: 'from_user_id', type: 'int', unsigned: true, nullable: true }) fromUserId!: number | null;
  @Column({ name: 'to_user_id', type: 'int', unsigned: true }) toUserId!: number;
  @Column({ name: 'expected_cash', type: 'decimal', precision: 14, scale: 2 }) expectedCash!: string;
  @Column({ name: 'expected_cheque', type: 'decimal', precision: 14, scale: 2 }) expectedCheque!: string;
  @Column({ name: 'expected_card', type: 'decimal', precision: 14, scale: 2 }) expectedCard!: string;
  @Column({ name: 'expected_slip', type: 'decimal', precision: 14, scale: 2 }) expectedSlip!: string;
  @Column({ name: 'counted_cash', type: 'decimal', precision: 14, scale: 2 }) countedCash!: string;
  @Column({ name: 'counted_cheque', type: 'decimal', precision: 14, scale: 2 }) countedCheque!: string;
  @Column({ name: 'counted_card', type: 'decimal', precision: 14, scale: 2 }) countedCard!: string;
  @Column({ name: 'counted_slip', type: 'decimal', precision: 14, scale: 2 }) countedSlip!: string;
  @Column({ name: 'variance_total', type: 'decimal', precision: 14, scale: 2 }) varianceTotal!: string;
  @Column({ type: 'json', nullable: true }) denominations!: Record<string, number> | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
}
