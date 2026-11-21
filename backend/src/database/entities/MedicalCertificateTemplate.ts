import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export const CERTIFICATE_TYPES = ['sick_leave', 'fitness', 'medical_report', 'referral_letter', 'death', 'birth_notification', 'other'] as const;
export type CertificateType = (typeof CERTIFICATE_TYPES)[number];

@Entity({ name: 'medical_certificate_templates' })
@Index('uq_medical_certificate_templates_code', ['code'], { unique: true })
export class MedicalCertificateTemplate {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ type: 'varchar', length: 40 }) code!: string;
  @Column({ type: 'varchar', length: 160 }) name!: string;
  @Column({ name: 'certificate_type', type: 'enum', enum: CERTIFICATE_TYPES }) certificateType!: CertificateType;
  @Column({ type: 'varchar', length: 255, nullable: true }) description!: string | null;
  @Column({ type: 'text' }) body!: string;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @Column({ name: 'updated_by_user_id', type: 'int', unsigned: true, nullable: true }) updatedByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
