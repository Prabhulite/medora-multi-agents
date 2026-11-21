import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'store_issue_lines' })
export class StoreIssueLine {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'issue_id', type: 'int', unsigned: true }) issueId!: number;
  @Column({ name: 'request_line_id', type: 'int', unsigned: true, nullable: true }) requestLineId!: number | null;
  @Column({ name: 'item_id', type: 'int', unsigned: true }) itemId!: number;
  @Column({ name: 'batch_id', type: 'int', unsigned: true }) batchId!: number;
  @Column({ name: 'received_batch_id', type: 'int', unsigned: true, nullable: true }) receivedBatchId!: number | null;
  @Column({ type: 'int', unsigned: true }) quantity!: number;
  @Column({ name: 'unit_cost', type: 'decimal', precision: 14, scale: 2 }) unitCost!: string;
  @Column({ name: 'line_total', type: 'decimal', precision: 14, scale: 2 }) lineTotal!: string;
  @Column({ name: 'returned_qty', type: 'int', unsigned: true, default: 0 }) returnedQty!: number;
}
