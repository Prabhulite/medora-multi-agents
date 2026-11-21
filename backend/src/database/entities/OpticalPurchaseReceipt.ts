import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'optical_purchase_receipts' })
@Index('uq_optical_receipt_number', ['receiptNumber'], { unique: true })
export class OpticalPurchaseReceipt {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'receipt_number', type: 'varchar', length: 40 }) receiptNumber!: string;
  @Column({ name: 'supplier_id', type: 'int', unsigned: true, nullable: true }) supplierId!: number | null;
  @Column({ name: 'received_on', type: 'date' }) receivedOn!: string;
  @Column({ name: 'invoice_reference', type: 'varchar', length: 80, nullable: true }) invoiceReference!: string | null;
  @Column({ name: 'total_cost', type: 'decimal', precision: 14, scale: 2, default: 0 }) totalCost!: string;
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
}
