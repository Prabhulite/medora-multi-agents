import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type CreditBillStatus = 'outstanding' | 'partially_settled' | 'settled' | 'cancelled';
export type CreditBillType = 'opd' | 'inpatient' | 'pharmacy' | 'other';

@Entity({ name: 'credit_bills' })
@Index('uq_credit_bills_number', ['billNumber'], { unique: true })
@Index('idx_credit_bills_company_status', ['companyId', 'status'])
@Index('idx_credit_bills_invoice', ['invoiceId'])
export class CreditBill {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'bill_number', type: 'varchar', length: 40 }) billNumber!: string;
  @Column({ name: 'company_id', type: 'int', unsigned: true }) companyId!: number;
  @Column({ name: 'invoice_id', type: 'int', unsigned: true }) invoiceId!: number;
  @Column({ name: 'patient_id', type: 'int', unsigned: true }) patientId!: number;
  @Column({ name: 'coverage_id', type: 'int', unsigned: true, nullable: true }) coverageId!: number | null;
  @Column({ name: 'bill_type', type: 'enum', enum: ['opd', 'inpatient', 'pharmacy', 'other'], default: 'opd' }) billType!: CreditBillType;
  @Column({ name: 'bill_date', type: 'date' }) billDate!: string;
  @Column({ name: 'due_date', type: 'date' }) dueDate!: string;
  @Column({ type: 'decimal', precision: 14, scale: 2 }) amount!: string;
  @Column({ name: 'settled_amount', type: 'decimal', precision: 14, scale: 2, default: 0 }) settledAmount!: string;
  @Column({ name: 'adjusted_amount', type: 'decimal', precision: 14, scale: 2, default: 0 }) adjustedAmount!: string;
  @Column({ type: 'enum', enum: ['outstanding', 'partially_settled', 'settled', 'cancelled'], default: 'outstanding' }) status!: CreditBillStatus;
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ name: 'cancel_reason', type: 'varchar', length: 500, nullable: true }) cancelReason!: string | null;
  @Column({ name: 'cancelled_by_user_id', type: 'int', unsigned: true, nullable: true }) cancelledByUserId!: number | null;
  @Column({ name: 'cancelled_at', type: 'timestamp', precision: 6, nullable: true }) cancelledAt!: Date | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
