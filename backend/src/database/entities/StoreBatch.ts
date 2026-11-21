import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'store_batches' })
export class StoreBatch {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'store_id', type: 'int', unsigned: true }) storeId!: number;
  @Column({ name: 'item_id', type: 'int', unsigned: true }) itemId!: number;
  @Column({ name: 'batch_no', type: 'varchar', length: 80, nullable: true }) batchNo!: string | null;
  @Column({ name: 'expiry_date', type: 'date', nullable: true }) expiryDate!: string | null;
  @Column({ name: 'unit_cost', type: 'decimal', precision: 14, scale: 2, default: 0 }) unitCost!: string;
  @Column({ type: 'int', unsigned: true, default: 0 }) quantity!: number;
  @Column({ name: 'received_on', type: 'date' }) receivedOn!: string;
  @Column({ name: 'source_type', type: 'enum', enum: ['grn', 'transfer'] }) sourceType!: 'grn' | 'transfer';
  @Column({ name: 'source_id', type: 'int', unsigned: true, nullable: true }) sourceId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
