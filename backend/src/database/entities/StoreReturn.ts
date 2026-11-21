import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'store_returns' })
@Index('uq_store_returns_number', ['returnNumber'], { unique: true })
export class StoreReturn {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'return_number', type: 'varchar', length: 40 }) returnNumber!: string;
  @Column({ name: 'return_type', type: 'enum', enum: ['purchase', 'issue'] }) returnType!: 'purchase' | 'issue';
  @Column({ name: 'grn_id', type: 'int', unsigned: true, nullable: true }) grnId!: number | null;
  @Column({ name: 'issue_id', type: 'int', unsigned: true, nullable: true }) issueId!: number | null;
  @Column({ name: 'store_id', type: 'int', unsigned: true }) storeId!: number;
  @Column({ name: 'supplier_id', type: 'int', unsigned: true, nullable: true }) supplierId!: number | null;
  @Column({ name: 'department_id', type: 'int', unsigned: true, nullable: true }) departmentId!: number | null;
  @Column({ name: 'returned_on', type: 'date' }) returnedOn!: string;
  @Column({ name: 'total_value', type: 'decimal', precision: 14, scale: 2, default: 0 }) totalValue!: string;
  @Column({ type: 'varchar', length: 500 }) reason!: string;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
}
