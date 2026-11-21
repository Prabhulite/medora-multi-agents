import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'hr_loans' })
@Index('uq_hr_loans_no', ['loanNo'], { unique: true })
export class HrLoan {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'loan_no', type: 'varchar', length: 40 }) loanNo!: string;
  @Column({ name: 'employee_id', type: 'int', unsigned: true }) employeeId!: number;
  @Column({ name: 'loan_type', type: 'enum', enum: ['loan', 'advance'], default: 'loan' }) loanType!: 'loan' | 'advance';
  @Column({ name: 'principal', type: 'decimal', precision: 14, scale: 2 }) principal!: string;
  @Column({ name: 'installment_count', type: 'int', unsigned: true }) installmentCount!: number;
  @Column({ name: 'start_month', type: 'char', length: 7 }) startMonth!: string;
  @Column({ name: 'balance', type: 'decimal', precision: 14, scale: 2 }) balance!: string;
  @Column({ name: 'status', type: 'enum', enum: ['active', 'settled', 'cancelled'], default: 'active' }) status!: 'active' | 'settled' | 'cancelled';
  @Column({ name: 'reason', type: 'varchar', length: 500, nullable: true }) reason!: string | null;
  @Column({ name: 'cancel_reason', type: 'varchar', length: 500, nullable: true }) cancelReason!: string | null;
  @Column({ name: 'cancelled_by_user_id', type: 'int', unsigned: true, nullable: true }) cancelledByUserId!: number | null;
  @Column({ name: 'cancelled_at', type: 'timestamp', precision: 6, nullable: true }) cancelledAt!: Date | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
