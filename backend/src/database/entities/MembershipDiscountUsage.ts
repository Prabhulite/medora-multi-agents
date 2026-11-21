import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import type { MembershipDiscountArea } from './MembershipSchemeDiscount.js';

/**
 * Utilisation log: a membership discount applied to an invoice. A STORED generated column
 * `dedupe_key` (invoice-area-category while status = 'recorded') with a unique index prevents
 * recording the same discount twice; it is intentionally not mapped here.
 */
@Entity({ name: 'membership_discount_usages' })
@Index('idx_membership_discount_usages_date', ['appliedOn', 'status'])
export class MembershipDiscountUsage {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'membership_id', type: 'int', unsigned: true }) membershipId!: number;
  @Column({ name: 'scheme_id', type: 'int', unsigned: true }) schemeId!: number;
  @Column({ name: 'patient_id', type: 'int', unsigned: true }) patientId!: number;
  @Column({ name: 'invoice_id', type: 'int', unsigned: true }) invoiceId!: number;
  @Column({ type: 'enum', enum: ['opd', 'inpatient', 'pharmacy', 'laboratory', 'radiology'] }) area!: MembershipDiscountArea;
  @Column({ name: 'service_category_id', type: 'int', unsigned: true, nullable: true }) serviceCategoryId!: number | null;
  @Column({ name: 'discount_percent', type: 'decimal', precision: 5, scale: 2 }) discountPercent!: string;
  @Column({ name: 'gross_amount', type: 'decimal', precision: 14, scale: 2, nullable: true }) grossAmount!: string | null;
  @Column({ name: 'discount_amount', type: 'decimal', precision: 14, scale: 2 }) discountAmount!: string;
  @Column({ name: 'applied_on', type: 'date' }) appliedOn!: string;
  @Column({ type: 'enum', enum: ['recorded', 'reversed'], default: 'recorded' }) status!: 'recorded' | 'reversed';
  @Column({ name: 'reversal_reason', type: 'varchar', length: 500, nullable: true }) reversalReason!: string | null;
  @Column({ name: 'reversed_by_user_id', type: 'int', unsigned: true, nullable: true }) reversedByUserId!: number | null;
  @Column({ name: 'reversed_at', type: 'timestamp', precision: 6, nullable: true }) reversedAt!: Date | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
}
