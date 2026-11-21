import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'credit_settlement_allocations' })
@Index('uq_credit_allocations_settlement_bill', ['settlementId', 'creditBillId'], { unique: true })
@Index('idx_credit_allocations_bill', ['creditBillId'])
export class CreditSettlementAllocation {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'settlement_id', type: 'int', unsigned: true }) settlementId!: number;
  @Column({ name: 'credit_bill_id', type: 'int', unsigned: true }) creditBillId!: number;
  @Column({ type: 'decimal', precision: 14, scale: 2 }) amount!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
}
