import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** Which stock batch(es) an order line consumed; used to return stock on cancellation. */
@Entity({ name: 'optical_order_allocations' })
@Index('idx_optical_alloc_line', ['orderLineId'])
export class OpticalOrderAllocation {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'order_line_id', type: 'int', unsigned: true }) orderLineId!: number;
  @Column({ name: 'batch_id', type: 'int', unsigned: true }) batchId!: number;
  @Column({ type: 'int', unsigned: true }) quantity!: number;
  @Column({ type: 'boolean', default: false }) returned!: boolean;
}
