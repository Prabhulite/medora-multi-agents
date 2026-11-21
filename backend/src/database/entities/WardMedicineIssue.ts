import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'ward_medicine_issues' })
@Index('uq_ward_medicine_issues_number', ['issueNumber'], { unique: true })
export class WardMedicineIssue {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'issue_number', type: 'varchar', length: 40 }) issueNumber!: string;
  @Column({ name: 'request_id', type: 'int', unsigned: true }) requestId!: number;
  @Column({ type: 'enum', enum: ['issued', 'received'], default: 'issued' }) status!: 'issued' | 'received';
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ name: 'issued_by_user_id', type: 'int', unsigned: true, nullable: true }) issuedByUserId!: number | null;
  @CreateDateColumn({ name: 'issued_at', type: 'timestamp', precision: 6 }) issuedAt!: Date;
  @Column({ name: 'received_by_user_id', type: 'int', unsigned: true, nullable: true }) receivedByUserId!: number | null;
  @Column({ name: 'received_at', type: 'timestamp', precision: 6, nullable: true }) receivedAt!: Date | null;
}
