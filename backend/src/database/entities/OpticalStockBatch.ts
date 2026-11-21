import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'optical_stock_batches' })
@Index('idx_optical_batch_product', ['productId', 'quantityOnHand'])
export class OpticalStockBatch {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'product_id', type: 'int', unsigned: true }) productId!: number;
  @Column({ name: 'receipt_id', type: 'int', unsigned: true }) receiptId!: number;
  @Column({ name: 'batch_number', type: 'varchar', length: 60 }) batchNumber!: string;
  @Column({ name: 'received_on', type: 'date' }) receivedOn!: string;
  @Column({ name: 'expiry_date', type: 'date', nullable: true }) expiryDate!: string | null;
  @Column({ name: 'quantity_received', type: 'int', unsigned: true }) quantityReceived!: number;
  @Column({ name: 'quantity_on_hand', type: 'int', unsigned: true }) quantityOnHand!: number;
  @Column({ name: 'unit_cost', type: 'decimal', precision: 14, scale: 2 }) unitCost!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
