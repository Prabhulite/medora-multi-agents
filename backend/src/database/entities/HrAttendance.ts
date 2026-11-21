import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'hr_attendance' })
@Index('uq_hr_attendance_employee_date', ['employeeId', 'workDate'], { unique: true })
export class HrAttendance {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'employee_id', type: 'int', unsigned: true }) employeeId!: number;
  @Column({ name: 'work_date', type: 'date' }) workDate!: string;
  @Column({ name: 'status', type: 'enum', enum: ['present', 'absent', 'on_leave', 'holiday', 'off'], default: 'present' }) status!: 'present' | 'absent' | 'on_leave' | 'holiday' | 'off';
  @Column({ name: 'check_in', type: 'time', nullable: true }) checkIn!: string | null;
  @Column({ name: 'check_out', type: 'time', nullable: true }) checkOut!: string | null;
  @Column({ name: 'expected_start', type: 'time' }) expectedStart!: string;
  @Column({ name: 'expected_end', type: 'time' }) expectedEnd!: string;
  @Column({ name: 'is_late', type: 'boolean', default: false }) isLate!: boolean;
  @Column({ name: 'is_early_out', type: 'boolean', default: false }) isEarlyOut!: boolean;
  @Column({ name: 'late_minutes', type: 'int', unsigned: true, default: 0 }) lateMinutes!: number;
  @Column({ name: 'early_minutes', type: 'int', unsigned: true, default: 0 }) earlyMinutes!: number;
  @Column({ name: 'worked_minutes', type: 'int', unsigned: true, default: 0 }) workedMinutes!: number;
  @Column({ name: 'source', type: 'enum', enum: ['manual', 'import'], default: 'manual' }) source!: 'manual' | 'import';
  @Column({ name: 'remarks', type: 'varchar', length: 255, nullable: true }) remarks!: string | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
