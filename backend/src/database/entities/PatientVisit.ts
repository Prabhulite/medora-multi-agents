import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Department } from './Department.js';
import { Doctor } from './Doctor.js';
import { Patient } from './Patient.js';
import { User } from './User.js';

export type PatientVisitType = 'OP' | 'IP' | 'EMERGENCY';
export type PatientVisitStatus =
  | 'registered'
  | 'in_progress'
  | 'consulting'
  | 'completed'
  | 'cancelled';

@Entity({ name: 'patient_visits' })
export class PatientVisit {
  @PrimaryGeneratedColumn({ unsigned: true })
  id!: number;

  @Column({ name: 'patient_id', type: 'int', unsigned: true })
  patientId!: number;

  @ManyToOne(() => Patient, (patient) => patient.visits, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'patient_id' })
  patient!: Patient;

  @Column({ name: 'visit_number', type: 'varchar', length: 40, unique: true })
  visitNumber!: string;

  @Column({ name: 'op_number', type: 'varchar', length: 40, unique: true, nullable: true })
  opNumber!: string | null;

  @Column({ name: 'ip_number', type: 'varchar', length: 40, nullable: true })
  ipNumber!: string | null;

  @Column({ name: 'visit_type', type: 'varchar', length: 20, default: 'OP' })
  visitType!: PatientVisitType;

  @Column({ name: 'visit_at', type: 'timestamp' })
  visitAt!: Date;

  @Column({ name: 'checked_out_at', type: 'timestamp', nullable: true })
  checkedOutAt!: Date | null;

  @Column({ name: 'checked_out_by_id', type: 'int', unsigned: true, nullable: true })
  checkedOutById!: number | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'checked_out_by_id' })
  checkedOutBy!: User | null;

  @Column({ name: 'consultation_started_at', type: 'timestamp', nullable: true })
  consultationStartedAt!: Date | null;

  @Column({ name: 'consultation_started_by_id', type: 'int', unsigned: true, nullable: true })
  consultationStartedById!: number | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'consultation_started_by_id' })
  consultationStartedBy!: User | null;

  @Column({ name: 'department_id', type: 'int', unsigned: true, nullable: true })
  departmentId!: number | null;

  @ManyToOne(() => Department, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'department_id' })
  department!: Department | null;

  @Column({ name: 'doctor_id', type: 'int', unsigned: true, nullable: true })
  doctorId!: number | null;

  @ManyToOne(() => Doctor, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'doctor_id' })
  doctor!: Doctor | null;

  @Column({ name: 'nature_of_visit', type: 'varchar', length: 60, nullable: true })
  natureOfVisit!: string | null;

  @Column({ name: 'purpose_of_visit', type: 'varchar', length: 255, nullable: true })
  purposeOfVisit!: string | null;

  @Column({ name: 'visit_referred_by', type: 'varchar', length: 120, nullable: true })
  visitReferredBy!: string | null;

  @Column({ name: 'appointment_id', type: 'int', unsigned: true, nullable: true })
  appointmentId!: number | null;

  @Column({ name: 'is_mlc', type: 'boolean', default: false })
  isMlc!: boolean;

  @Column({ name: 'had_food', type: 'boolean', default: false })
  hadFood!: boolean;

  @Column({ name: 'token_number', type: 'int', unsigned: true, nullable: true })
  tokenNumber!: number | null;

  @Column({ type: 'varchar', length: 30, default: 'registered' })
  status!: PatientVisitStatus;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  // Captured at reception (or updated by the doctor) for this OP visit.
  @Column({ name: 'chief_complaint', type: 'varchar', length: 500, nullable: true }) chiefComplaint!: string | null;
  @Column({ name: 'bp_systolic', type: 'smallint', unsigned: true, nullable: true }) bpSystolic!: number | null;
  @Column({ name: 'bp_diastolic', type: 'smallint', unsigned: true, nullable: true }) bpDiastolic!: number | null;
  @Column({ name: 'pulse_rate', type: 'smallint', unsigned: true, nullable: true }) pulseRate!: number | null;
  @Column({ name: 'temperature_f', type: 'decimal', precision: 4, scale: 1, nullable: true }) temperatureF!: string | null;
  @Column({ name: 'spo2', type: 'tinyint', unsigned: true, nullable: true }) spo2!: number | null;
  @Column({ name: 'respiratory_rate', type: 'smallint', unsigned: true, nullable: true }) respiratoryRate!: number | null;
  @Column({ name: 'weight_kg', type: 'decimal', precision: 5, scale: 2, nullable: true }) weightKg!: string | null;
  @Column({ name: 'height_cm', type: 'decimal', precision: 5, scale: 1, nullable: true }) heightCm!: string | null;
  @Column({ name: 'blood_sugar_mg_dl', type: 'smallint', unsigned: true, nullable: true }) bloodSugarMgDl!: number | null;
  @Column({ name: 'vitals_recorded_at', type: 'timestamp', nullable: true }) vitalsRecordedAt!: Date | null;
  @Column({ name: 'vitals_recorded_by_id', type: 'int', unsigned: true, nullable: true }) vitalsRecordedById!: number | null;
  @Column({ name: 'consultation_completed_at', type: 'timestamp', nullable: true }) consultationCompletedAt!: Date | null;

  @Column({ name: 'created_by_id', type: 'int', unsigned: true, nullable: true })
  createdById!: number | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'created_by_id' })
  createdBy!: User | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp' })
  updatedAt!: Date;
}
