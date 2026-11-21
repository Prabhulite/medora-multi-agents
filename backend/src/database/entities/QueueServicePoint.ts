import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type QueueServicePointKind = 'pharmacy' | 'cashier' | 'lab_collection' | 'radiology' | 'opd_registration' | 'other';

@Entity({ name: 'queue_service_points' })
@Index('uq_queue_service_points_code', ['code'], { unique: true })
export class QueueServicePoint {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ type: 'varchar', length: 30 }) code!: string;
  @Column({ type: 'varchar', length: 120 }) name!: string;
  @Column({ type: 'enum', enum: ['pharmacy', 'cashier', 'lab_collection', 'radiology', 'opd_registration', 'other'] }) kind!: QueueServicePointKind;
  @Column({ name: 'token_prefix', type: 'varchar', length: 6 }) tokenPrefix!: string;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
