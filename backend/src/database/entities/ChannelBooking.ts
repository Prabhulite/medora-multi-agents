import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type ChannelBookingStatus = 'booked' | 'arrived' | 'consulted' | 'absent' | 'cancelled' | 'refunded';
export type ChannelBookingSource = 'walk_in' | 'phone' | 'agent';
export type ChannelPaymentStatus = 'paid' | 'unpaid' | 'credit';

@Entity({ name: 'channel_bookings' })
@Index('uq_channel_bookings_ref', ['bookingRef'], { unique: true })
@Index('uq_channel_bookings_session_number', ['sessionId', 'bookingNumber'], { unique: true })
@Index('idx_channel_bookings_patient', ['patientId'])
export class ChannelBooking {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'booking_ref', type: 'varchar', length: 30 }) bookingRef!: string;
  @Column({ name: 'session_id', type: 'int', unsigned: true }) sessionId!: number;
  @Column({ name: 'booking_number', type: 'int', unsigned: true }) bookingNumber!: number;
  @Column({ name: 'patient_id', type: 'int', unsigned: true }) patientId!: number;
  @Column({ type: 'enum', enum: ['walk_in', 'phone', 'agent'], default: 'walk_in' }) source!: ChannelBookingSource;
  @Column({ name: 'agent_name', type: 'varchar', length: 120, nullable: true }) agentName!: string | null;
  @Column({ name: 'agent_ref', type: 'varchar', length: 60, nullable: true }) agentRef!: string | null;
  @Column({ name: 'doctor_fee', type: 'decimal', precision: 14, scale: 2 }) doctorFee!: string;
  @Column({ name: 'hospital_fee', type: 'decimal', precision: 14, scale: 2 }) hospitalFee!: string;
  @Column({ name: 'total_fee', type: 'decimal', precision: 14, scale: 2 }) totalFee!: string;
  @Column({ name: 'payment_status', type: 'enum', enum: ['paid', 'unpaid', 'credit'], default: 'unpaid' }) paymentStatus!: ChannelPaymentStatus;
  @Column({ name: 'payment_method', type: 'varchar', length: 30, nullable: true }) paymentMethod!: string | null;
  @Column({ name: 'paid_at', type: 'timestamp', nullable: true }) paidAt!: Date | null;
  @Column({ name: 'paid_by_user_id', type: 'int', unsigned: true, nullable: true }) paidByUserId!: number | null;
  @Column({ type: 'enum', enum: ['booked', 'arrived', 'consulted', 'absent', 'cancelled', 'refunded'], default: 'booked' }) status!: ChannelBookingStatus;
  @Column({ name: 'arrived_at', type: 'timestamp', nullable: true }) arrivedAt!: Date | null;
  @Column({ name: 'consulted_at', type: 'timestamp', nullable: true }) consultedAt!: Date | null;
  @Column({ name: 'refund_due', type: 'boolean', default: false }) refundDue!: boolean;
  @Column({ name: 'refund_amount', type: 'decimal', precision: 14, scale: 2, default: 0 }) refundAmount!: string;
  @Column({ name: 'refund_method', type: 'varchar', length: 30, nullable: true }) refundMethod!: string | null;
  @Column({ name: 'refunded_at', type: 'timestamp', nullable: true }) refundedAt!: Date | null;
  @Column({ name: 'refunded_by_user_id', type: 'int', unsigned: true, nullable: true }) refundedByUserId!: number | null;
  @Column({ name: 'cancel_reason', type: 'varchar', length: 500, nullable: true }) cancelReason!: string | null;
  @Column({ name: 'cancelled_by_user_id', type: 'int', unsigned: true, nullable: true }) cancelledByUserId!: number | null;
  @Column({ name: 'cancelled_at', type: 'timestamp', nullable: true }) cancelledAt!: Date | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
