import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'hr_payroll_runs' })
@Index('uq_hr_payroll_runs_period', ['period'], { unique: true })
@Index('uq_hr_payroll_runs_no', ['runNo'], { unique: true })
export class HrPayrollRun {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'run_no', type: 'varchar', length: 40 }) runNo!: string;
  @Column({ type: 'char', length: 7 }) period!: string;
  @Column({ name: 'period_start', type: 'date' }) periodStart!: string;
  @Column({ name: 'period_end', type: 'date' }) periodEnd!: string;
  @Column({ name: 'status', type: 'enum', enum: ['draft', 'approved', 'paid'], default: 'draft' }) status!: 'draft' | 'approved' | 'paid';
  @Column({ name: 'employee_count', type: 'int', unsigned: true, default: 0 }) employeeCount!: number;
  @Column({ name: 'total_gross', type: 'decimal', precision: 14, scale: 2, default: 0 }) totalGross!: string;
  @Column({ name: 'total_deductions', type: 'decimal', precision: 14, scale: 2, default: 0 }) totalDeductions!: string;
  @Column({ name: 'total_net', type: 'decimal', precision: 14, scale: 2, default: 0 }) totalNet!: string;
  @Column({ name: 'total_employer', type: 'decimal', precision: 14, scale: 2, default: 0 }) totalEmployer!: string;
  @Column({ name: 'notes', type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ name: 'generated_by_user_id', type: 'int', unsigned: true, nullable: true }) generatedByUserId!: number | null;
  @Column({ name: 'generated_at', type: 'timestamp', precision: 6 }) generatedAt!: Date;
  @Column({ name: 'approved_by_user_id', type: 'int', unsigned: true, nullable: true }) approvedByUserId!: number | null;
  @Column({ name: 'approved_at', type: 'timestamp', precision: 6, nullable: true }) approvedAt!: Date | null;
  @Column({ name: 'paid_by_user_id', type: 'int', unsigned: true, nullable: true }) paidByUserId!: number | null;
  @Column({ name: 'paid_at', type: 'timestamp', precision: 6, nullable: true }) paidAt!: Date | null;
  @Column({ name: 'payment_reference', type: 'varchar', length: 120, nullable: true }) paymentReference!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
