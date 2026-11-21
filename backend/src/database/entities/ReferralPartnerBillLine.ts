import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

export type ReferralBillLineType = 'service' | 'lab_test' | 'manual';

@Entity({ name: 'referral_partner_bill_lines' })
export class ReferralPartnerBillLine {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'bill_id', type: 'int', unsigned: true }) billId!: number;
  @Column({ name: 'line_type', type: 'enum', enum: ['service', 'lab_test', 'manual'] }) lineType!: ReferralBillLineType;
  @Column({ name: 'service_id', type: 'int', unsigned: true, nullable: true }) serviceId!: number | null;
  @Column({ name: 'lab_test_id', type: 'int', unsigned: true, nullable: true }) labTestId!: number | null;
  @Column({ name: 'item_code', type: 'varchar', length: 40, nullable: true }) itemCode!: string | null;
  @Column({ type: 'varchar', length: 180 }) description!: string;
  @Column({ type: 'int', unsigned: true }) quantity!: number;
  @Column({ name: 'unit_price', type: 'decimal', precision: 14, scale: 2 }) unitPrice!: string;
  @Column({ name: 'line_total', type: 'decimal', precision: 14, scale: 2 }) lineTotal!: string;
  @Column({ type: 'boolean', default: false }) refunded!: boolean;
  @Column({ name: 'refund_reason', type: 'varchar', length: 500, nullable: true }) refundReason!: string | null;
  @Column({ name: 'refunded_at', type: 'timestamp', precision: 6, nullable: true }) refundedAt!: Date | null;
  @Column({ name: 'refunded_by_user_id', type: 'int', unsigned: true, nullable: true }) refundedByUserId!: number | null;
}
