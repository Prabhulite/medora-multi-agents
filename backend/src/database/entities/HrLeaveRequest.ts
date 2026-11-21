import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'hr_leave_requests' })
@Index('uq_hr_leave_requests_no', ['requestNo'], { unique: true })
export class HrLeaveRequest {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'request_no', type: 'varchar', length: 40 }) requestNo!: string;
  @Column({ name: 'employee_id', type: 'int', unsigned: true }) employeeId!: number;
  @Column({ name: 'leave_type_id', type: 'int', unsigned: true }) leaveTypeId!: number;
  @Column({ name: 'from_date', type: 'date' }) fromDate!: string;
  @Column({ name: 'to_date', type: 'date' }) toDate!: string;
  @Column({ name: 'half_day', type: 'boolean', default: false }) halfDay!: boolean;
  @Column({ type: 'decimal', precision: 6, scale: 2 }) days!: string;
  @Column({ name: 'reason', type: 'varchar', length: 500, nullable: true }) reason!: string | null;
  @Column({ name: 'status', type: 'enum', enum: ['pending', 'approved', 'rejected', 'cancelled'], default: 'pending' }) status!: 'pending' | 'approved' | 'rejected' | 'cancelled';
  @Column({ name: 'decided_by_user_id', type: 'int', unsigned: true, nullable: true }) decidedByUserId!: number | null;
  @Column({ name: 'decided_at', type: 'timestamp', precision: 6, nullable: true }) decidedAt!: Date | null;
  @Column({ name: 'decision_note', type: 'varchar', length: 500, nullable: true }) decisionNote!: string | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
