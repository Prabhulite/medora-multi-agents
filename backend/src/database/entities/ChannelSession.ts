import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type ChannelSessionStatus = 'scheduled' | 'open' | 'closed' | 'cancelled';

@Entity({ name: 'channel_sessions' })
@Index('uq_channel_sessions_code', ['sessionCode'], { unique: true })
@Index('uq_channel_sessions_doctor_slot', ['doctorId', 'sessionDate', 'startTime'], { unique: true })
export class ChannelSession {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'session_code', type: 'varchar', length: 30 }) sessionCode!: string;
  @Column({ name: 'doctor_id', type: 'int', unsigned: true }) doctorId!: number;
  @Column({ name: 'session_date', type: 'date' }) sessionDate!: string;
  @Column({ name: 'start_time', type: 'time' }) startTime!: string;
  @Column({ name: 'end_time', type: 'time', nullable: true }) endTime!: string | null;
  @Column({ type: 'varchar', length: 80, nullable: true }) room!: string | null;
  @Column({ name: 'max_patients', type: 'int', unsigned: true }) maxPatients!: number;
  @Column({ name: 'doctor_fee', type: 'decimal', precision: 14, scale: 2 }) doctorFee!: string;
  @Column({ name: 'hospital_fee', type: 'decimal', precision: 14, scale: 2 }) hospitalFee!: string;
  @Column({ type: 'enum', enum: ['scheduled', 'open', 'closed', 'cancelled'], default: 'scheduled' }) status!: ChannelSessionStatus;
  @Column({ name: 'last_booking_number', type: 'int', unsigned: true, default: 0 }) lastBookingNumber!: number;
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ name: 'cancel_reason', type: 'varchar', length: 500, nullable: true }) cancelReason!: string | null;
  @Column({ name: 'cancelled_by_user_id', type: 'int', unsigned: true, nullable: true }) cancelledByUserId!: number | null;
  @Column({ name: 'cancelled_at', type: 'timestamp', nullable: true }) cancelledAt!: Date | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
