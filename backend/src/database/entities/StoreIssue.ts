import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type StoreIssueStatus = 'issued' | 'in_transit' | 'received' | 'cancelled';

@Entity({ name: 'store_issues' })
@Index('uq_store_issues_number', ['issueNumber'], { unique: true })
export class StoreIssue {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'issue_number', type: 'varchar', length: 40 }) issueNumber!: string;
  @Column({ name: 'issue_type', type: 'enum', enum: ['department', 'transfer'] }) issueType!: 'department' | 'transfer';
  @Column({ name: 'request_id', type: 'int', unsigned: true, nullable: true }) requestId!: number | null;
  @Column({ name: 'from_store_id', type: 'int', unsigned: true }) fromStoreId!: number;
  @Column({ name: 'to_store_id', type: 'int', unsigned: true, nullable: true }) toStoreId!: number | null;
  @Column({ name: 'department_id', type: 'int', unsigned: true, nullable: true }) departmentId!: number | null;
  @Column({ type: 'enum', enum: ['issued', 'in_transit', 'received', 'cancelled'] }) status!: StoreIssueStatus;
  @Column({ name: 'issued_on', type: 'date' }) issuedOn!: string;
  @Column({ name: 'total_value', type: 'decimal', precision: 14, scale: 2, default: 0 }) totalValue!: string;
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ name: 'issued_by_user_id', type: 'int', unsigned: true, nullable: true }) issuedByUserId!: number | null;
  @Column({ name: 'received_by_user_id', type: 'int', unsigned: true, nullable: true }) receivedByUserId!: number | null;
  @Column({ name: 'received_at', type: 'datetime', nullable: true }) receivedAt!: Date | null;
  @Column({ name: 'cancelled_by_user_id', type: 'int', unsigned: true, nullable: true }) cancelledByUserId!: number | null;
  @Column({ name: 'cancelled_at', type: 'datetime', nullable: true }) cancelledAt!: Date | null;
  @Column({ name: 'cancel_reason', type: 'varchar', length: 500, nullable: true }) cancelReason!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
