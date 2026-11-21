import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'hr_employees' })
@Index('uq_hr_employees_code', ['employeeCode'], { unique: true })
@Index('uq_hr_employees_user', ['userId'], { unique: true })
export class HrEmployee {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'employee_code', type: 'varchar', length: 40 }) employeeCode!: string;
  @Column({ name: 'user_id', type: 'int', unsigned: true, nullable: true }) userId!: number | null;
  @Column({ name: 'full_name', type: 'varchar', length: 160 }) fullName!: string;
  @Column({ name: 'national_id', type: 'varchar', length: 40, nullable: true }) nationalId!: string | null;
  @Column({ name: 'phone', type: 'varchar', length: 30, nullable: true }) phone!: string | null;
  @Column({ name: 'email', type: 'varchar', length: 160, nullable: true }) email!: string | null;
  @Column({ name: 'department_id', type: 'int', unsigned: true, nullable: true }) departmentId!: number | null;
  @Column({ name: 'designation', type: 'varchar', length: 120, nullable: true }) designation!: string | null;
  @Column({ name: 'employment_type', type: 'enum', enum: ['permanent', 'contract', 'probation', 'temporary', 'casual'], default: 'permanent' }) employmentType!: 'permanent' | 'contract' | 'probation' | 'temporary' | 'casual';
  @Column({ name: 'join_date', type: 'date' }) joinDate!: string;
  @Column({ name: 'resign_date', type: 'date', nullable: true }) resignDate!: string | null;
  @Column({ name: 'bank_name', type: 'varchar', length: 120, nullable: true }) bankName!: string | null;
  @Column({ name: 'bank_branch', type: 'varchar', length: 120, nullable: true }) bankBranch!: string | null;
  @Column({ name: 'bank_account_no', type: 'varchar', length: 40, nullable: true }) bankAccountNo!: string | null;
  @Column({ name: 'basic_salary', type: 'decimal', precision: 14, scale: 2, default: 0 }) basicSalary!: string;
  @Column({ name: 'epf_no', type: 'varchar', length: 40, nullable: true }) epfNo!: string | null;
  @Column({ name: 'etf_no', type: 'varchar', length: 40, nullable: true }) etfNo!: string | null;
  @Column({ name: 'status', type: 'enum', enum: ['active', 'suspended', 'resigned'], default: 'active' }) status!: 'active' | 'suspended' | 'resigned';
  @Column({ name: 'notes', type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
