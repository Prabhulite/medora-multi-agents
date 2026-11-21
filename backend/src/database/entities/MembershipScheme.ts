import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type MembershipKind = 'individual' | 'family' | 'corporate';

@Entity({ name: 'membership_schemes' })
@Index('uq_membership_schemes_code', ['code'], { unique: true })
export class MembershipScheme {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ type: 'varchar', length: 40 }) code!: string;
  @Column({ type: 'varchar', length: 160 }) name!: string;
  @Column({ type: 'enum', enum: ['individual', 'family', 'corporate'] }) kind!: MembershipKind;
  @Column({ name: 'validity_months', type: 'int', unsigned: true }) validityMonths!: number;
  @Column({ type: 'decimal', precision: 14, scale: 2, default: 0 }) fee!: string;
  @Column({ name: 'max_members', type: 'int', unsigned: true, default: 1 }) maxMembers!: number;
  @Column({ type: 'varchar', length: 500, nullable: true }) description!: string | null;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
