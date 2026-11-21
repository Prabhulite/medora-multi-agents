import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'hr_payslip_lines' })
export class HrPayslipLine {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'payslip_id', type: 'int', unsigned: true }) payslipId!: number;
  @Column({ name: 'kind', type: 'enum', enum: ['earning', 'deduction', 'employer_contribution'] }) kind!: 'earning' | 'deduction' | 'employer_contribution';
  @Column({ name: 'source', type: 'enum', enum: ['basic', 'component', 'loan', 'no_pay'] }) source!: 'basic' | 'component' | 'loan' | 'no_pay';
  @Column({ name: 'code', type: 'varchar', length: 40 }) code!: string;
  @Column({ name: 'name', type: 'varchar', length: 160 }) name!: string;
  @Column({ name: 'amount', type: 'decimal', precision: 14, scale: 2 }) amount!: string;
  @Column({ name: 'component_id', type: 'int', unsigned: true, nullable: true }) componentId!: number | null;
  @Column({ name: 'loan_installment_id', type: 'int', unsigned: true, nullable: true }) loanInstallmentId!: number | null;
  @Column({ name: 'is_statutory', type: 'boolean', default: false }) isStatutory!: boolean;
  @Column({ name: 'sort_order', type: 'int', default: 0 }) sortOrder!: number;
}
