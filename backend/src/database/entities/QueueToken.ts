import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type QueueTokenStatus = 'waiting' | 'called' | 'serving' | 'completed' | 'skipped' | 'cancelled';
export type QueueTokenPriority = 'normal' | 'priority';

@Entity({ name: 'queue_tokens' })
@Index('uq_queue_tokens_point_day_seq', ['servicePointId', 'tokenDate', 'sequenceNo'], { unique: true })
@Index('idx_queue_tokens_point_status', ['servicePointId', 'tokenDate', 'status'])
export class QueueToken {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'service_point_id', type: 'int', unsigned: true }) servicePointId!: number;
  @Column({ name: 'token_date', type: 'date' }) tokenDate!: string;
  @Column({ name: 'sequence_no', type: 'int', unsigned: true }) sequenceNo!: number;
  @Column({ name: 'token_number', type: 'varchar', length: 20 }) tokenNumber!: string;
  @Column({ name: 'patient_id', type: 'int', unsigned: true, nullable: true }) patientId!: number | null;
  @Column({ name: 'reference_type', type: 'varchar', length: 30, nullable: true }) referenceType!: string | null;
  @Column({ name: 'reference_id', type: 'varchar', length: 60, nullable: true }) referenceId!: string | null;
  @Column({ type: 'enum', enum: ['normal', 'priority'], default: 'normal' }) priority!: QueueTokenPriority;
  @Column({ type: 'enum', enum: ['waiting', 'called', 'serving', 'completed', 'skipped', 'cancelled'], default: 'waiting' }) status!: QueueTokenStatus;
  @Column({ name: 'counter_id', type: 'int', unsigned: true, nullable: true }) counterId!: number | null;
  @Column({ name: 'call_count', type: 'int', unsigned: true, default: 0 }) callCount!: number;
  @Column({ name: 'transferred_from_token_id', type: 'int', unsigned: true, nullable: true }) transferredFromTokenId!: number | null;
  @Column({ type: 'varchar', length: 255, nullable: true }) notes!: string | null;
  @Column({ name: 'issued_by_user_id', type: 'int', unsigned: true, nullable: true }) issuedByUserId!: number | null;
  @Column({ name: 'called_by_user_id', type: 'int', unsigned: true, nullable: true }) calledByUserId!: number | null;
  @CreateDateColumn({ name: 'issued_at', type: 'timestamp', precision: 6 }) issuedAt!: Date;
  @Column({ name: 'called_at', type: 'timestamp', precision: 6, nullable: true }) calledAt!: Date | null;
  @Column({ name: 'serving_at', type: 'timestamp', precision: 6, nullable: true }) servingAt!: Date | null;
  @Column({ name: 'completed_at', type: 'timestamp', precision: 6, nullable: true }) completedAt!: Date | null;
  @Column({ name: 'skipped_at', type: 'timestamp', precision: 6, nullable: true }) skippedAt!: Date | null;
  @Column({ name: 'cancelled_at', type: 'timestamp', precision: 6, nullable: true }) cancelledAt!: Date | null;
  @Column({ name: 'cancel_reason', type: 'varchar', length: 255, nullable: true }) cancelReason!: string | null;
  @Column({ name: 'cancelled_by_user_id', type: 'int', unsigned: true, nullable: true }) cancelledByUserId!: number | null;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
