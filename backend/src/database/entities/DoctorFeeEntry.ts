import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type DoctorFeeSource = 'channelling' | 'opd' | 'surgery' | 'procedure' | 'other';
export type DoctorFeeStatus = 'due' | 'paid' | 'cancelled';

@Entity({ name: 'doctor_fee_entries' })
@Index('uq_doctor_fee_entries_booking', ['bookingId'], { unique: true })
@Index('idx_doctor_fee_entries_doctor_status', ['doctorId', 'status'])
export class DoctorFeeEntry {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'doctor_id', type: 'int', unsigned: true }) doctorId!: number;
  @Column({ type: 'enum', enum: ['channelling', 'opd', 'surgery', 'procedure', 'other'] }) source!: DoctorFeeSource;
  @Column({ name: 'booking_id', type: 'int', unsigned: true, nullable: true }) bookingId!: number | null;
  @Column({ name: 'patient_id', type: 'int', unsigned: true, nullable: true }) patientId!: number | null;
  @Column({ type: 'varchar', length: 200 }) reference!: string;
  @Column({ name: 'service_date', type: 'date' }) serviceDate!: string;
  @Column({ type: 'decimal', precision: 14, scale: 2 }) amount!: string;
  @Column({ type: 'enum', enum: ['due', 'paid', 'cancelled'], default: 'due' }) status!: DoctorFeeStatus;
  @Column({ name: 'payout_id', type: 'int', unsigned: true, nullable: true }) payoutId!: number | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ name: 'cancel_reason', type: 'varchar', length: 500, nullable: true }) cancelReason!: string | null;
  @Column({ name: 'cancelled_by_user_id', type: 'int', unsigned: true, nullable: true }) cancelledByUserId!: number | null;
  @Column({ name: 'cancelled_at', type: 'timestamp', nullable: true }) cancelledAt!: Date | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
