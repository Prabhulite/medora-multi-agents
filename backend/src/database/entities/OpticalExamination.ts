import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'optical_examinations' })
@Index('uq_optical_exam_number', ['examNumber'], { unique: true })
@Index('idx_optical_exam_patient_date', ['patientId', 'examinedOn'])
export class OpticalExamination {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'exam_number', type: 'varchar', length: 40 }) examNumber!: string;
  @Column({ name: 'patient_id', type: 'int', unsigned: true }) patientId!: number;
  @Column({ name: 'examined_on', type: 'date' }) examinedOn!: string;
  @Column({ name: 'examiner_user_id', type: 'int', unsigned: true, nullable: true }) examinerUserId!: number | null;
  @Column({ name: 're_sph', type: 'decimal', precision: 5, scale: 2, nullable: true }) reSph!: string | null;
  @Column({ name: 're_cyl', type: 'decimal', precision: 5, scale: 2, nullable: true }) reCyl!: string | null;
  @Column({ name: 're_axis', type: 'smallint', unsigned: true, nullable: true }) reAxis!: number | null;
  @Column({ name: 're_add', type: 'decimal', precision: 4, scale: 2, nullable: true }) reAdd!: string | null;
  @Column({ name: 're_prism', type: 'varchar', length: 30, nullable: true }) rePrism!: string | null;
  @Column({ name: 're_va', type: 'varchar', length: 20, nullable: true }) reVa!: string | null;
  @Column({ name: 're_near_va', type: 'varchar', length: 20, nullable: true }) reNearVa!: string | null;
  @Column({ name: 'le_sph', type: 'decimal', precision: 5, scale: 2, nullable: true }) leSph!: string | null;
  @Column({ name: 'le_cyl', type: 'decimal', precision: 5, scale: 2, nullable: true }) leCyl!: string | null;
  @Column({ name: 'le_axis', type: 'smallint', unsigned: true, nullable: true }) leAxis!: number | null;
  @Column({ name: 'le_add', type: 'decimal', precision: 4, scale: 2, nullable: true }) leAdd!: string | null;
  @Column({ name: 'le_prism', type: 'varchar', length: 30, nullable: true }) lePrism!: string | null;
  @Column({ name: 'le_va', type: 'varchar', length: 20, nullable: true }) leVa!: string | null;
  @Column({ name: 'le_near_va', type: 'varchar', length: 20, nullable: true }) leNearVa!: string | null;
  @Column({ name: 'pd_distance', type: 'decimal', precision: 4, scale: 1, nullable: true }) pdDistance!: string | null;
  @Column({ name: 'pd_near', type: 'decimal', precision: 4, scale: 1, nullable: true }) pdNear!: string | null;
  @Column({ name: 'recommended_lens_type', type: 'varchar', length: 80, nullable: true }) recommendedLensType!: string | null;
  @Column({ name: 'valid_until', type: 'date', nullable: true }) validUntil!: string | null;
  @Column({ type: 'varchar', length: 1000, nullable: true }) notes!: string | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
