import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { Doctor } from './Doctor.js';
import { CERTIFICATE_TYPES, MedicalCertificateTemplate, type CertificateType } from './MedicalCertificateTemplate.js';
import { Patient } from './Patient.js';
import { User } from './User.js';

export type MedicalCertificateStatus = 'issued' | 'revoked';

@Entity({ name: 'medical_certificates' })
@Index('uq_medical_certificates_number', ['certificateNumber'], { unique: true })
export class MedicalCertificate {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'certificate_number', type: 'varchar', length: 40 }) certificateNumber!: string;
  @Column({ name: 'patient_id', type: 'int', unsigned: true }) patientId!: number;
  @ManyToOne(() => Patient, { onDelete: 'RESTRICT' }) @JoinColumn({ name: 'patient_id' }) patient!: Patient;
  @Column({ name: 'doctor_id', type: 'int', unsigned: true }) doctorId!: number;
  @ManyToOne(() => Doctor, { onDelete: 'RESTRICT' }) @JoinColumn({ name: 'doctor_id' }) doctor!: Doctor;
  @Column({ name: 'encounter_id', type: 'int', unsigned: true, nullable: true }) encounterId!: number | null;
  @Column({ name: 'admission_id', type: 'int', unsigned: true, nullable: true }) admissionId!: number | null;
  @Column({ name: 'template_id', type: 'int', unsigned: true }) templateId!: number;
  @ManyToOne(() => MedicalCertificateTemplate, { onDelete: 'RESTRICT' }) @JoinColumn({ name: 'template_id' }) template!: MedicalCertificateTemplate;
  @Column({ name: 'certificate_type', type: 'enum', enum: CERTIFICATE_TYPES }) certificateType!: CertificateType;
  @Column({ type: 'varchar', length: 160 }) title!: string;
  @Column({ name: 'issue_date', type: 'date' }) issueDate!: string;
  @Column({ name: 'from_date', type: 'date', nullable: true }) fromDate!: string | null;
  @Column({ name: 'to_date', type: 'date', nullable: true }) toDate!: string | null;
  @Column({ type: 'int', unsigned: true, nullable: true }) days!: number | null;
  @Column({ type: 'varchar', length: 255, nullable: true }) diagnosis!: string | null;
  @Column({ type: 'varchar', length: 2000, nullable: true }) remarks!: string | null;
  @Column({ name: 'rendered_html', type: 'mediumtext' }) renderedHtml!: string;
  @Column({ type: 'enum', enum: ['issued', 'revoked'], default: 'issued' }) status!: MedicalCertificateStatus;
  @Column({ name: 'revoke_reason', type: 'varchar', length: 500, nullable: true }) revokeReason!: string | null;
  @Column({ name: 'revoked_by_user_id', type: 'int', unsigned: true, nullable: true }) revokedByUserId!: number | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true }) @JoinColumn({ name: 'revoked_by_user_id' }) revokedBy!: User | null;
  @Column({ name: 'revoked_at', type: 'timestamp', precision: 6, nullable: true }) revokedAt!: Date | null;
  @Column({ name: 'print_count', type: 'int', unsigned: true, default: 0 }) printCount!: number;
  @Column({ name: 'last_printed_at', type: 'timestamp', precision: 6, nullable: true }) lastPrintedAt!: Date | null;
  @Column({ name: 'last_printed_by_user_id', type: 'int', unsigned: true, nullable: true }) lastPrintedByUserId!: number | null;
  @Column({ name: 'issued_by_user_id', type: 'int', unsigned: true, nullable: true }) issuedByUserId!: number | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true }) @JoinColumn({ name: 'issued_by_user_id' }) issuedBy!: User | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
