import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type CreditCompanyType = 'corporate' | 'insurer' | 'government';

@Entity({ name: 'credit_companies' })
@Index('uq_credit_companies_code', ['code'], { unique: true })
export class CreditCompany {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ type: 'varchar', length: 40 }) code!: string;
  @Column({ type: 'varchar', length: 160 }) name!: string;
  @Column({ name: 'company_type', type: 'enum', enum: ['corporate', 'insurer', 'government'], default: 'corporate' }) companyType!: CreditCompanyType;
  @Column({ name: 'contact_person', type: 'varchar', length: 120, nullable: true }) contactPerson!: string | null;
  @Column({ type: 'varchar', length: 40, nullable: true }) phone!: string | null;
  @Column({ type: 'varchar', length: 160, nullable: true }) email!: string | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) address!: string | null;
  @Column({ name: 'credit_limit', type: 'decimal', precision: 14, scale: 2, nullable: true }) creditLimit!: string | null;
  @Column({ name: 'credit_days', type: 'int', unsigned: true, default: 30 }) creditDays!: number;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
