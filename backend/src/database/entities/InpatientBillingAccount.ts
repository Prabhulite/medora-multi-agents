import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'inpatient_billing_accounts' })
@Index('uq_inpatient_billing_accounts_admission', ['admissionId'], { unique: true })
export class InpatientBillingAccount {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'admission_id', type: 'int', unsigned: true }) admissionId!: number;
  @Column({ name: 'patient_id', type: 'int', unsigned: true }) patientId!: number;
  @Column({ type: 'enum', enum: ['open', 'finalized'], default: 'open' }) status!: 'open' | 'finalized';
  @Column({ name: 'invoice_id', type: 'int', unsigned: true, nullable: true }) invoiceId!: number | null;
  @Column({ type: 'decimal', precision: 14, scale: 2, default: 0 }) discount!: string;
  @Column({ type: 'decimal', precision: 14, scale: 2, default: 0 }) tax!: string;
  @Column({ name: 'finalized_at', type: 'timestamp', precision: 6, nullable: true }) finalizedAt!: Date | null;
  @Column({ name: 'finalized_by_user_id', type: 'int', unsigned: true, nullable: true }) finalizedByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
