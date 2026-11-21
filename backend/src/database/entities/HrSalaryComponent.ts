import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'hr_salary_components' })
@Index('uq_hr_salary_components_code', ['code'], { unique: true })
export class HrSalaryComponent {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'code', type: 'varchar', length: 30 }) code!: string;
  @Column({ name: 'name', type: 'varchar', length: 120 }) name!: string;
  @Column({ name: 'kind', type: 'enum', enum: ['earning', 'deduction', 'employer_contribution'] }) kind!: 'earning' | 'deduction' | 'employer_contribution';
  @Column({ name: 'calc_type', type: 'enum', enum: ['fixed', 'percent_of_basic'] }) calcType!: 'fixed' | 'percent_of_basic';
  @Column({ name: 'amount', type: 'decimal', precision: 14, scale: 2, default: 0 }) amount!: string;
  @Column({ type: 'decimal', precision: 7, scale: 4, default: 0 }) percentage!: string;
  @Column({ name: 'is_statutory', type: 'boolean', default: false }) isStatutory!: boolean;
  @Column({ name: 'applies_to_all', type: 'boolean', default: false }) appliesToAll!: boolean;
  @Column({ name: 'sort_order', type: 'int', default: 100 }) sortOrder!: number;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
