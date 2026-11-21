import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type CreditAdjustmentStatus = 'pending' | 'approved' | 'rejected';

@Entity({ name: 'credit_adjustments' })
@Index('uq_credit_adjustments_number', ['adjustmentNumber'], { unique: true })
@Index('idx_credit_adjustments_bill', ['creditBillId'])
@Index('idx_credit_adjustments_company_status', ['companyId', 'status'])
export class CreditAdjustment {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'adjustment_number', type: 'varchar', length: 40 }) adjustmentNumber!: string;
  @Column({ name: 'company_id', type: 'int', unsigned: true }) companyId!: number;
  @Column({ name: 'credit_bill_id', type: 'int', unsigned: true }) creditBillId!: number;
  @Column({ name: 'adjustment_type', type: 'enum', enum: ['credit_note', 'write_off'] }) adjustmentType!: 'credit_note' | 'write_off';
  @Column({ type: 'decimal', precision: 14, scale: 2 }) amount!: string;
  @Column({ type: 'varchar', length: 500 }) reason!: string;
  @Column({ type: 'enum', enum: ['pending', 'approved', 'rejected'], default: 'pending' }) status!: CreditAdjustmentStatus;
  @Column({ name: 'requested_by_user_id', type: 'int', unsigned: true, nullable: true }) requestedByUserId!: number | null;
  @Column({ name: 'decided_by_user_id', type: 'int', unsigned: true, nullable: true }) decidedByUserId!: number | null;
  @Column({ name: 'decided_at', type: 'timestamp', precision: 6, nullable: true }) decidedAt!: Date | null;
  @Column({ name: 'decision_note', type: 'varchar', length: 500, nullable: true }) decisionNote!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
