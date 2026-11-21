import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'store_items' })
@Index('uq_store_items_code', ['code'], { unique: true })
export class StoreItem {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ type: 'varchar', length: 40 }) code!: string;
  @Column({ type: 'varchar', length: 160 }) name!: string;
  @Column({ name: 'category_id', type: 'int', unsigned: true }) categoryId!: number;
  @Column({ type: 'varchar', length: 30 }) unit!: string;
  @Column({ type: 'varchar', length: 120, nullable: true }) make!: string | null;
  @Column({ name: 'reorder_level', type: 'int', unsigned: true, default: 0 }) reorderLevel!: number;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
