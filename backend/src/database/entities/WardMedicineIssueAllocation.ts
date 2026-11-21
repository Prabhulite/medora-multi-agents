import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'ward_medicine_issue_allocations' })
@Index('idx_ward_medicine_issue_allocations_issue', ['issueId'])
export class WardMedicineIssueAllocation {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'issue_id', type: 'int', unsigned: true }) issueId!: number;
  @Column({ name: 'request_line_id', type: 'int', unsigned: true }) requestLineId!: number;
  @Column({ name: 'batch_id', type: 'int', unsigned: true }) batchId!: number;
  @Column({ type: 'int', unsigned: true }) quantity!: number;
  @Column({ name: 'returned_quantity', type: 'int', unsigned: true, default: 0 }) returnedQuantity!: number;
  @Column({ name: 'unit_price', type: 'decimal', precision: 14, scale: 2 }) unitPrice!: string;
  @Column({ name: 'stock_transaction_id', type: 'int', unsigned: true }) stockTransactionId!: number;
}
