import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type StoreRequestStatus = 'pending' | 'partially_issued' | 'issued' | 'cancelled';

@Entity({ name: 'store_requests' })
@Index('uq_store_requests_number', ['requestNumber'], { unique: true })
export class StoreRequest {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'request_number', type: 'varchar', length: 40 }) requestNumber!: string;
  @Column({ name: 'from_store_id', type: 'int', unsigned: true }) fromStoreId!: number;
  @Column({ name: 'department_id', type: 'int', unsigned: true, nullable: true }) departmentId!: number | null;
  @Column({ name: 'to_store_id', type: 'int', unsigned: true, nullable: true }) toStoreId!: number | null;
  @Column({ type: 'enum', enum: ['pending', 'partially_issued', 'issued', 'cancelled'], default: 'pending' }) status!: StoreRequestStatus;
  @Column({ name: 'requested_on', type: 'date' }) requestedOn!: string;
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ name: 'requested_by_user_id', type: 'int', unsigned: true, nullable: true }) requestedByUserId!: number | null;
  @Column({ name: 'cancelled_by_user_id', type: 'int', unsigned: true, nullable: true }) cancelledByUserId!: number | null;
  @Column({ name: 'cancelled_at', type: 'datetime', nullable: true }) cancelledAt!: Date | null;
  @Column({ name: 'cancel_reason', type: 'varchar', length: 500, nullable: true }) cancelReason!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
