import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'ward_medicine_returns' })
@Index('uq_ward_medicine_returns_number', ['returnNumber'], { unique: true })
export class WardMedicineReturn {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'return_number', type: 'varchar', length: 40 }) returnNumber!: string;
  @Column({ name: 'allocation_id', type: 'int', unsigned: true }) allocationId!: number;
  @Column({ type: 'int', unsigned: true }) quantity!: number;
  @Column({ type: 'varchar', length: 500 }) reason!: string;
  @Column({ name: 'stock_transaction_id', type: 'int', unsigned: true }) stockTransactionId!: number;
  @Column({ name: 'returned_by_user_id', type: 'int', unsigned: true, nullable: true }) returnedByUserId!: number | null;
  @CreateDateColumn({ name: 'returned_at', type: 'timestamp', precision: 6 }) returnedAt!: Date;
}
