import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'hr_leave_entitlements' })
@Index('uq_hr_leave_entitlements', ['employeeId', 'leaveTypeId', 'year'], { unique: true })
export class HrLeaveEntitlement {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'employee_id', type: 'int', unsigned: true }) employeeId!: number;
  @Column({ name: 'leave_type_id', type: 'int', unsigned: true }) leaveTypeId!: number;
  @Column({ type: 'smallint', unsigned: true }) year!: number;
  @Column({ type: 'decimal', precision: 6, scale: 2 }) days!: string;
  @Column({ name: 'updated_by_user_id', type: 'int', unsigned: true, nullable: true }) updatedByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
