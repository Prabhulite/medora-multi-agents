import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'credit_company_coverages' })
@Index('idx_credit_coverages_patient', ['patientId'])
@Index('idx_credit_coverages_company', ['companyId'])
export class CreditCompanyCoverage {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'company_id', type: 'int', unsigned: true }) companyId!: number;
  @Column({ name: 'patient_id', type: 'int', unsigned: true }) patientId!: number;
  @Column({ name: 'member_number', type: 'varchar', length: 80 }) memberNumber!: string;
  @Column({ name: 'employee_name', type: 'varchar', length: 160, nullable: true }) employeeName!: string | null;
  @Column({ type: 'varchar', length: 40, nullable: true }) relationship!: string | null;
  @Column({ name: 'valid_from', type: 'date' }) validFrom!: string;
  @Column({ name: 'valid_to', type: 'date', nullable: true }) validTo!: string | null;
  @Column({ name: 'coverage_percent', type: 'decimal', precision: 5, scale: 2, default: 100 }) coveragePercent!: string;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
