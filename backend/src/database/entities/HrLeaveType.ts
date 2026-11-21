import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'hr_leave_types' })
@Index('uq_hr_leave_types_code', ['code'], { unique: true })
export class HrLeaveType {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'code', type: 'varchar', length: 30 }) code!: string;
  @Column({ name: 'name', type: 'varchar', length: 120 }) name!: string;
  @Column({ name: 'yearly_entitlement', type: 'decimal', precision: 6, scale: 2, nullable: true }) yearlyEntitlement!: string | null;
  @Column({ name: 'is_paid', type: 'boolean', default: true }) isPaid!: boolean;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
