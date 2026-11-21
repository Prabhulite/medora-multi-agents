import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'inpatient_room_tariffs' })
export class InpatientRoomTariff {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'ward_id', type: 'int', unsigned: true }) wardId!: number;
  @Column({ name: 'bed_id', type: 'int', unsigned: true, nullable: true }) bedId!: number | null;
  @Column({ name: 'daily_rate', type: 'decimal', precision: 14, scale: 2 }) dailyRate!: string;
  @Column({ name: 'effective_from', type: 'date' }) effectiveFrom!: string;
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
