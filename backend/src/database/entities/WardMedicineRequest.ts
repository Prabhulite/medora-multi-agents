import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'ward_medicine_requests' })
@Index('uq_ward_medicine_requests_number', ['requestNumber'], { unique: true })
export class WardMedicineRequest {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'request_number', type: 'varchar', length: 40 }) requestNumber!: string;
  @Column({ name: 'admission_id', type: 'int', unsigned: true }) admissionId!: number;
  @Column({ name: 'patient_id', type: 'int', unsigned: true }) patientId!: number;
  @Column({ name: 'ward_id', type: 'int', unsigned: true, nullable: true }) wardId!: number | null;
  @Column({ type: 'enum', enum: ['requested', 'partially_issued', 'issued', 'cancelled'], default: 'requested' }) status!: 'requested' | 'partially_issued' | 'issued' | 'cancelled';
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ name: 'requested_by_user_id', type: 'int', unsigned: true, nullable: true }) requestedByUserId!: number | null;
  @CreateDateColumn({ name: 'requested_at', type: 'timestamp', precision: 6 }) requestedAt!: Date;
  @Column({ name: 'cancel_reason', type: 'varchar', length: 500, nullable: true }) cancelReason!: string | null;
  @Column({ name: 'cancelled_by_user_id', type: 'int', unsigned: true, nullable: true }) cancelledByUserId!: number | null;
  @Column({ name: 'cancelled_at', type: 'timestamp', precision: 6, nullable: true }) cancelledAt!: Date | null;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
