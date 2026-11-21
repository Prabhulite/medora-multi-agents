import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type MembershipRelation = 'self' | 'spouse' | 'child' | 'parent' | 'other';
export type MembershipMemberStatus = 'active' | 'inactive' | 'removed';

/**
 * A patient covered by a membership. The table also has a STORED generated column
 * `active_patient_id` (patient_id while status = 'active') with a unique index, which enforces
 * one active membership per patient at the database level; it is intentionally not mapped here.
 */
@Entity({ name: 'membership_members' })
@Index('idx_membership_members_membership', ['membershipId', 'status'])
export class MembershipMember {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'membership_id', type: 'int', unsigned: true }) membershipId!: number;
  @Column({ name: 'patient_id', type: 'int', unsigned: true }) patientId!: number;
  @Column({ type: 'enum', enum: ['self', 'spouse', 'child', 'parent', 'other'] }) relation!: MembershipRelation;
  @Column({ type: 'enum', enum: ['active', 'inactive', 'removed'], default: 'active' }) status!: MembershipMemberStatus;
  @Column({ name: 'joined_on', type: 'date' }) joinedOn!: string;
  @Column({ name: 'ended_on', type: 'date', nullable: true }) endedOn!: string | null;
  @Column({ name: 'end_reason', type: 'varchar', length: 500, nullable: true }) endReason!: string | null;
  @Column({ name: 'ended_by_user_id', type: 'int', unsigned: true, nullable: true }) endedByUserId!: number | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
