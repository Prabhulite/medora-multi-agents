import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'optical_order_lines' })
@Index('idx_optical_line_order', ['orderId'])
export class OpticalOrderLine {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'order_id', type: 'int', unsigned: true }) orderId!: number;
  @Column({ name: 'product_id', type: 'int', unsigned: true }) productId!: number;
  @Column({ type: 'int', unsigned: true }) quantity!: number;
  @Column({ name: 'unit_price', type: 'decimal', precision: 14, scale: 2 }) unitPrice!: string;
  @Column({ type: 'decimal', precision: 14, scale: 2, default: 0 }) discount!: string;
  @Column({ name: 'line_total', type: 'decimal', precision: 14, scale: 2 }) lineTotal!: string;
  @Column({ type: 'varchar', length: 255, nullable: true }) description!: string | null;
}
