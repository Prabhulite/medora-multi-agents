import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'queue_counters' })
@Index('uq_queue_counters_point_name', ['servicePointId', 'name'], { unique: true })
export class QueueCounter {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'service_point_id', type: 'int', unsigned: true }) servicePointId!: number;
  @Column({ type: 'varchar', length: 60 }) name!: string;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
