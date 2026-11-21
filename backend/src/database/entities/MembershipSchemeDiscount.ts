import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

export type MembershipDiscountArea = 'opd' | 'inpatient' | 'pharmacy' | 'laboratory' | 'radiology';
export const MEMBERSHIP_DISCOUNT_AREAS: MembershipDiscountArea[] = ['opd', 'inpatient', 'pharmacy', 'laboratory', 'radiology'];

/** One discount rule: area-wide when serviceCategoryId is null, otherwise a per service-category override. */
@Entity({ name: 'membership_scheme_discounts' })
export class MembershipSchemeDiscount {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'scheme_id', type: 'int', unsigned: true }) schemeId!: number;
  @Column({ type: 'enum', enum: MEMBERSHIP_DISCOUNT_AREAS }) area!: MembershipDiscountArea;
  @Column({ name: 'service_category_id', type: 'int', unsigned: true, nullable: true }) serviceCategoryId!: number | null;
  @Column({ name: 'discount_percent', type: 'decimal', precision: 5, scale: 2 }) discountPercent!: string;
}
