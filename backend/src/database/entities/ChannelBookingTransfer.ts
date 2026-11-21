import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'channel_booking_transfers' })
@Index('idx_channel_booking_transfers_booking', ['bookingId'])
export class ChannelBookingTransfer {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'booking_id', type: 'int', unsigned: true }) bookingId!: number;
  @Column({ name: 'from_session_id', type: 'int', unsigned: true }) fromSessionId!: number;
  @Column({ name: 'from_booking_number', type: 'int', unsigned: true }) fromBookingNumber!: number;
  @Column({ name: 'to_session_id', type: 'int', unsigned: true }) toSessionId!: number;
  @Column({ name: 'to_booking_number', type: 'int', unsigned: true }) toBookingNumber!: number;
  @Column({ type: 'varchar', length: 500, nullable: true }) reason!: string | null;
  @Column({ name: 'transferred_by_user_id', type: 'int', unsigned: true, nullable: true }) transferredByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
}
