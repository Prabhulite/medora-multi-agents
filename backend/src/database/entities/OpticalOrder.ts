import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export const OPTICAL_ORDER_STATUSES = ['ordered', 'in_lab', 'ready', 'delivered', 'cancelled'] as const;
export type OpticalOrderStatus = (typeof OPTICAL_ORDER_STATUSES)[number];

@Entity({ name: 'optical_orders' })
@Index('uq_optical_order_number', ['orderNumber'], { unique: true })
export class OpticalOrder {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'order_number', type: 'varchar', length: 40 }) orderNumber!: string;
  @Column({ name: 'patient_id', type: 'int', unsigned: true }) patientId!: number;
  @Column({ name: 'examination_id', type: 'int', unsigned: true, nullable: true }) examinationId!: number | null;
  @Column({ name: 'order_date', type: 'date' }) orderDate!: string;
  @Column({ type: 'enum', enum: OPTICAL_ORDER_STATUSES, default: 'ordered' }) status!: OpticalOrderStatus;
  @Column({ name: 'lens_details', type: 'varchar', length: 500, nullable: true }) lensDetails!: string | null;
  @Column({ name: 'lab_name', type: 'varchar', length: 120, nullable: true }) labName!: string | null;
  @Column({ name: 'expected_on', type: 'date', nullable: true }) expectedOn!: string | null;
  @Column({ name: 'job_notes', type: 'varchar', length: 1000, nullable: true }) jobNotes!: string | null;
  @Column({ type: 'decimal', precision: 14, scale: 2, default: 0 }) subtotal!: string;
  @Column({ name: 'discount_total', type: 'decimal', precision: 14, scale: 2, default: 0 }) discountTotal!: string;
  @Column({ name: 'net_total', type: 'decimal', precision: 14, scale: 2, default: 0 }) netTotal!: string;
  @Column({ name: 'amount_paid', type: 'decimal', precision: 14, scale: 2, default: 0 }) amountPaid!: string;
  @Column({ name: 'amount_refunded', type: 'decimal', precision: 14, scale: 2, default: 0 }) amountRefunded!: string;
  @Column({ name: 'in_lab_at', type: 'timestamp', precision: 6, nullable: true }) inLabAt!: Date | null;
  @Column({ name: 'ready_at', type: 'timestamp', precision: 6, nullable: true }) readyAt!: Date | null;
  @Column({ name: 'delivered_at', type: 'timestamp', precision: 6, nullable: true }) deliveredAt!: Date | null;
  @Column({ name: 'cancelled_at', type: 'timestamp', precision: 6, nullable: true }) cancelledAt!: Date | null;
  @Column({ name: 'cancelled_by_user_id', type: 'int', unsigned: true, nullable: true }) cancelledByUserId!: number | null;
  @Column({ name: 'cancel_reason', type: 'varchar', length: 500, nullable: true }) cancelReason!: string | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
