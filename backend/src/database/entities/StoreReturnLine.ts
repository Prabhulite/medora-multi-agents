import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'store_return_lines' })
export class StoreReturnLine {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'return_id', type: 'int', unsigned: true }) returnId!: number;
  @Column({ name: 'grn_line_id', type: 'int', unsigned: true, nullable: true }) grnLineId!: number | null;
  @Column({ name: 'issue_line_id', type: 'int', unsigned: true, nullable: true }) issueLineId!: number | null;
  @Column({ name: 'item_id', type: 'int', unsigned: true }) itemId!: number;
  @Column({ name: 'batch_id', type: 'int', unsigned: true }) batchId!: number;
  @Column({ type: 'int', unsigned: true }) quantity!: number;
  @Column({ name: 'unit_cost', type: 'decimal', precision: 14, scale: 2 }) unitCost!: string;
  @Column({ name: 'line_total', type: 'decimal', precision: 14, scale: 2 }) lineTotal!: string;
}
