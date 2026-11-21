import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'store_adjustments' })
@Index('uq_store_adjustments_number', ['adjustmentNumber'], { unique: true })
export class StoreAdjustment {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'adjustment_number', type: 'varchar', length: 40 }) adjustmentNumber!: string;
  @Column({ name: 'store_id', type: 'int', unsigned: true }) storeId!: number;
  @Column({ name: 'item_id', type: 'int', unsigned: true }) itemId!: number;
  @Column({ name: 'batch_id', type: 'int', unsigned: true }) batchId!: number;
  @Column({ name: 'previous_qty', type: 'int', unsigned: true }) previousQty!: number;
  @Column({ name: 'new_qty', type: 'int', unsigned: true }) newQty!: number;
  @Column({ name: 'unit_cost', type: 'decimal', precision: 14, scale: 2 }) unitCost!: string;
  @Column({ type: 'varchar', length: 500 }) reason!: string;
  @Column({ name: 'adjusted_on', type: 'date' }) adjustedOn!: string;
  @Column({ name: 'approved_by_user_id', type: 'int', unsigned: true, nullable: true }) approvedByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
}
