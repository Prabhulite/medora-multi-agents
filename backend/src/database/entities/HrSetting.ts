import { Column, Entity, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'hr_settings' })
export class HrSetting {
  @Column({ type: 'int', unsigned: true, primary: true }) id!: number;
  @Column({ name: 'work_start_time', type: 'time' }) workStartTime!: string;
  @Column({ name: 'work_end_time', type: 'time' }) workEndTime!: string;
  @Column({ name: 'late_grace_minutes', type: 'int', unsigned: true, default: 10 }) lateGraceMinutes!: number;
  @Column({ name: 'early_grace_minutes', type: 'int', unsigned: true, default: 0 }) earlyGraceMinutes!: number;
  @Column({ name: 'no_pay_divisor', type: 'int', unsigned: true, default: 30 }) noPayDivisor!: number;
  @Column({ name: 'updated_by_user_id', type: 'int', unsigned: true, nullable: true }) updatedByUserId!: number | null;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
