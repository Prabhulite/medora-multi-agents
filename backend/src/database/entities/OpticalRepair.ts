import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export const OPTICAL_REPAIR_STATUSES = ['received', 'in_repair', 'ready', 'delivered', 'cancelled'] as const;
export type OpticalRepairStatus = (typeof OPTICAL_REPAIR_STATUSES)[number];

@Entity({ name: 'optical_repairs' })
@Index('uq_optical_repair_number', ['repairNumber'], { unique: true })
export class OpticalRepair {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'repair_number', type: 'varchar', length: 40 }) repairNumber!: string;
  @Column({ name: 'patient_id', type: 'int', unsigned: true, nullable: true }) patientId!: number | null;
  @Column({ name: 'customer_name', type: 'varchar', length: 160 }) customerName!: string;
  @Column({ name: 'customer_phone', type: 'varchar', length: 40, nullable: true }) customerPhone!: string | null;
  @Column({ name: 'item_description', type: 'varchar', length: 255 }) itemDescription!: string;
  @Column({ type: 'varchar', length: 500 }) problem!: string;
  @Column({ name: 'received_on', type: 'date' }) receivedOn!: string;
  @Column({ name: 'expected_on', type: 'date', nullable: true }) expectedOn!: string | null;
  @Column({ type: 'decimal', precision: 14, scale: 2, default: 0 }) estimate!: string;
  @Column({ type: 'decimal', precision: 14, scale: 2, nullable: true }) charges!: string | null;
  @Column({ name: 'amount_paid', type: 'decimal', precision: 14, scale: 2, default: 0 }) amountPaid!: string;
  @Column({ name: 'amount_refunded', type: 'decimal', precision: 14, scale: 2, default: 0 }) amountRefunded!: string;
  @Column({ type: 'enum', enum: OPTICAL_REPAIR_STATUSES, default: 'received' }) status!: OpticalRepairStatus;
  @Column({ name: 'work_done', type: 'varchar', length: 500, nullable: true }) workDone!: string | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ name: 'in_repair_at', type: 'timestamp', precision: 6, nullable: true }) inRepairAt!: Date | null;
  @Column({ name: 'ready_at', type: 'timestamp', precision: 6, nullable: true }) readyAt!: Date | null;
  @Column({ name: 'delivered_at', type: 'timestamp', precision: 6, nullable: true }) deliveredAt!: Date | null;
  @Column({ name: 'cancelled_at', type: 'timestamp', precision: 6, nullable: true }) cancelledAt!: Date | null;
  @Column({ name: 'cancelled_by_user_id', type: 'int', unsigned: true, nullable: true }) cancelledByUserId!: number | null;
  @Column({ name: 'cancel_reason', type: 'varchar', length: 500, nullable: true }) cancelReason!: string | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
