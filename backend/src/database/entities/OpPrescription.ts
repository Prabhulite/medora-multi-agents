import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/** One OP prescription written by a doctor in a consultation. Its medicine lines are rows in `prescriptions`. */
@Entity({ name: 'op_prescriptions' })
export class OpPrescription {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'rx_number', type: 'varchar', length: 30 }) rxNumber!: string;
  @Column({ name: 'patient_id', type: 'int', unsigned: true }) patientId!: number;
  @Column({ name: 'visit_id', type: 'int', unsigned: true, nullable: true }) visitId!: number | null;
  @Column({ name: 'doctor_id', type: 'int', unsigned: true, nullable: true }) doctorId!: number | null;
  @Column({ name: 'chief_complaint', type: 'varchar', length: 500, nullable: true }) chiefComplaint!: string | null;
  @Column({ type: 'varchar', length: 500 }) diagnosis!: string;
  @Column({ name: 'examination_notes', type: 'text', nullable: true }) examinationNotes!: string | null;
  @Column({ type: 'varchar', length: 1000, nullable: true }) investigations!: string | null;
  @Column({ type: 'text', nullable: true }) advice!: string | null;
  @Column({ name: 'follow_up_date', type: 'date', nullable: true }) followUpDate!: string | null;
  @Column({ type: 'varchar', length: 20, default: 'active' }) status!: 'active' | 'cancelled';
  @Column({ name: 'print_count', type: 'int', unsigned: true, default: 0 }) printCount!: number;
  @Column({ name: 'created_by_id', type: 'int', unsigned: true, nullable: true }) createdById!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp' }) updatedAt!: Date;
}
