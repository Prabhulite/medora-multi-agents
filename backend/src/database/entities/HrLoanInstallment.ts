import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'hr_loan_installments' })
@Index('uq_hr_loan_installments', ['loanId', 'installmentNo'], { unique: true })
export class HrLoanInstallment {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'loan_id', type: 'int', unsigned: true }) loanId!: number;
  @Column({ name: 'installment_no', type: 'int', unsigned: true }) installmentNo!: number;
  @Column({ name: 'due_month', type: 'char', length: 7 }) dueMonth!: string;
  @Column({ name: 'amount', type: 'decimal', precision: 14, scale: 2 }) amount!: string;
  @Column({ name: 'status', type: 'enum', enum: ['pending', 'deducted', 'cancelled'], default: 'pending' }) status!: 'pending' | 'deducted' | 'cancelled';
  @Column({ name: 'payslip_id', type: 'int', unsigned: true, nullable: true }) payslipId!: number | null;
  @Column({ name: 'deducted_at', type: 'timestamp', precision: 6, nullable: true }) deductedAt!: Date | null;
}
