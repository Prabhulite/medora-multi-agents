import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'store_grns' })
@Index('uq_store_grns_number', ['grnNumber'], { unique: true })
export class StoreGrn {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'grn_number', type: 'varchar', length: 40 }) grnNumber!: string;
  @Column({ name: 'store_id', type: 'int', unsigned: true }) storeId!: number;
  @Column({ name: 'supplier_id', type: 'int', unsigned: true }) supplierId!: number;
  @Column({ name: 'received_on', type: 'date' }) receivedOn!: string;
  @Column({ name: 'supplier_invoice_no', type: 'varchar', length: 80, nullable: true }) supplierInvoiceNo!: string | null;
  @Column({ name: 'total_amount', type: 'decimal', precision: 14, scale: 2, default: 0 }) totalAmount!: string;
  @Column({ type: 'enum', enum: ['received', 'cancelled'], default: 'received' }) status!: 'received' | 'cancelled';
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @Column({ name: 'cancelled_by_user_id', type: 'int', unsigned: true, nullable: true }) cancelledByUserId!: number | null;
  @Column({ name: 'cancelled_at', type: 'datetime', nullable: true }) cancelledAt!: Date | null;
  @Column({ name: 'cancel_reason', type: 'varchar', length: 500, nullable: true }) cancelReason!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
