import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type ReferralPartnerType = 'collecting_centre' | 'agency' | 'online_agent';

@Entity({ name: 'referral_partners' })
@Index('uq_referral_partners_code', ['code'], { unique: true })
export class ReferralPartner {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'partner_type', type: 'enum', enum: ['collecting_centre', 'agency', 'online_agent'] }) partnerType!: ReferralPartnerType;
  @Column({ type: 'varchar', length: 40 }) code!: string;
  @Column({ type: 'varchar', length: 160 }) name!: string;
  @Column({ name: 'contact_person', type: 'varchar', length: 120, nullable: true }) contactPerson!: string | null;
  @Column({ type: 'varchar', length: 30, nullable: true }) phone!: string | null;
  @Column({ type: 'varchar', length: 120, nullable: true }) email!: string | null;
  @Column({ type: 'varchar', length: 300, nullable: true }) address!: string | null;
  @Column({ name: 'credit_limit', type: 'decimal', precision: 14, scale: 2, default: 0 }) creditLimit!: string;
  @Column({ name: 'commission_percent', type: 'decimal', precision: 5, scale: 2, default: 0 }) commissionPercent!: string;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
