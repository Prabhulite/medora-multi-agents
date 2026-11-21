import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'hr_payslips' })
@Index('uq_hr_payslips_run_employee', ['runId', 'employeeId'], { unique: true })
export class HrPayslip {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'run_id', type: 'int', unsigned: true }) runId!: number;
  @Column({ name: 'employee_id', type: 'int', unsigned: true }) employeeId!: number;
  @Column({ name: 'employee_code', type: 'varchar', length: 40 }) employeeCode!: string;
  @Column({ name: 'employee_name', type: 'varchar', length: 160 }) employeeName!: string;
  @Column({ name: 'department_id', type: 'int', unsigned: true, nullable: true }) departmentId!: number | null;
  @Column({ name: 'department_name', type: 'varchar', length: 120, nullable: true }) departmentName!: string | null;
  @Column({ name: 'designation', type: 'varchar', length: 120, nullable: true }) designation!: string | null;
  @Column({ name: 'bank_name', type: 'varchar', length: 120, nullable: true }) bankName!: string | null;
  @Column({ name: 'bank_account_no', type: 'varchar', length: 40, nullable: true }) bankAccountNo!: string | null;
  @Column({ name: 'epf_no', type: 'varchar', length: 40, nullable: true }) epfNo!: string | null;
  @Column({ name: 'basic_salary', type: 'decimal', precision: 14, scale: 2 }) basicSalary!: string;
  @Column({ name: 'no_pay_days', type: 'decimal', precision: 6, scale: 2, default: 0 }) noPayDays!: string;
  @Column({ name: 'gross_earnings', type: 'decimal', precision: 14, scale: 2 }) grossEarnings!: string;
  @Column({ name: 'total_deductions', type: 'decimal', precision: 14, scale: 2 }) totalDeductions!: string;
  @Column({ name: 'net_pay', type: 'decimal', precision: 14, scale: 2 }) netPay!: string;
  @Column({ name: 'employer_contributions', type: 'decimal', precision: 14, scale: 2, default: 0 }) employerContributions!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
}
