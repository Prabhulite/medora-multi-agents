import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'radiology_modalities' })
export class RadiologyModality {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'modality_code', type: 'varchar', length: 40, unique: true }) modalityCode!: string;
  @Column({ name: 'modality_name', type: 'varchar', length: 180 }) modalityName!: string;
  @Column({ type: 'varchar', length: 80, nullable: true }) category!: string | null;
  @Column({ name: 'turnaround_hours', type: 'int', unsigned: true, default: 24 }) turnaroundHours!: number;
  @Column({ type: 'decimal', precision: 12, scale: 2, default: 0 }) price!: string;
  /** GST % included in the price (null / 0 = exempt). */
  @Column({ name: 'gst_rate', type: 'decimal', precision: 5, scale: 2, nullable: true }) gstRate!: string | null;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp' }) updatedAt!: Date;
}
