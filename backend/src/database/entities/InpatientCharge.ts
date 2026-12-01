import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

export type InpatientChargeCategory = 'room' | 'service' | 'professional' | 'pharmacy' | 'other';

@Entity({ name: 'inpatient_charges' })
@Index('idx_inpatient_charges_account', ['accountId', 'status', 'category'])
export class InpatientCharge {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'account_id', type: 'int', unsigned: true }) accountId!: number;
  @Column({ name: 'admission_id', type: 'int', unsigned: true, nullable: true }) admissionId!: number | null;
  @Column({ type: 'enum', enum: ['room', 'service', 'professional', 'pharmacy', 'other'] }) category!: InpatientChargeCategory;
  /** Heading on the printed bill (see bill-heads.ts); null on lines made before headings existed. */
  @Column({ name: 'bill_head', type: 'varchar', length: 40, nullable: true }) billHead!: string | null;
  @Column({ name: 'charge_date', type: 'date' }) chargeDate!: string;
  @Column({ type: 'varchar', length: 255 }) description!: string;
  @Column({ name: 'charge_master_id', type: 'int', unsigned: true, nullable: true }) chargeMasterId!: number | null;
  @Column({ name: 'doctor_id', type: 'int', unsigned: true, nullable: true }) doctorId!: number | null;
  @Column({ name: 'ward_id', type: 'int', unsigned: true, nullable: true }) wardId!: number | null;
  @Column({ name: 'bed_id', type: 'int', unsigned: true, nullable: true }) bedId!: number | null;
  @Column({ name: 'allocation_id', type: 'int', unsigned: true, nullable: true }) allocationId!: number | null;
  @Column({ type: 'decimal', precision: 10, scale: 2 }) quantity!: string;
  @Column({ name: 'unit_price', type: 'decimal', precision: 14, scale: 2 }) unitPrice!: string;
  @Column({ type: 'decimal', precision: 14, scale: 2 }) amount!: string;
  /** GST % included in the price (null / 0 = exempt). */
  @Column({ name: 'gst_rate', type: 'decimal', precision: 5, scale: 2, nullable: true }) gstRate!: string | null;
  /** 'in_package': covered by a treatment package on this bill — shown, not charged again. */
  @Column({ type: 'enum', enum: ['active', 'cancelled', 'in_package'], default: 'active' }) status!: 'active' | 'cancelled' | 'in_package';
  @Column({ name: 'bill_package_id', type: 'int', unsigned: true, nullable: true }) billPackageId!: number | null;
  @Column({ name: 'accrual_key', type: 'varchar', length: 60, nullable: true }) accrualKey!: string | null;
  @Column({ name: 'cancel_reason', type: 'varchar', length: 500, nullable: true }) cancelReason!: string | null;
  @Column({ name: 'cancelled_by_user_id', type: 'int', unsigned: true, nullable: true }) cancelledByUserId!: number | null;
  @Column({ name: 'cancelled_at', type: 'timestamp', precision: 6, nullable: true }) cancelledAt!: Date | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
}
