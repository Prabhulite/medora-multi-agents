import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

export const OPTICAL_PAYMENT_METHODS = ['cash', 'card', 'upi', 'bank_transfer', 'other'] as const;
export type OpticalPaymentMethod = (typeof OPTICAL_PAYMENT_METHODS)[number];

/** Advance / balance payments and refunds against an optical order or a repair job (exactly one of orderId / repairId). */
@Entity({ name: 'optical_payments' })
@Index('uq_optical_payment_receipt', ['receiptNumber'], { unique: true })
export class OpticalPayment {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'receipt_number', type: 'varchar', length: 40 }) receiptNumber!: string;
  @Column({ name: 'order_id', type: 'int', unsigned: true, nullable: true }) orderId!: number | null;
  @Column({ name: 'repair_id', type: 'int', unsigned: true, nullable: true }) repairId!: number | null;
  @Column({ type: 'enum', enum: ['payment', 'refund'], default: 'payment' }) kind!: 'payment' | 'refund';
  @Column({ type: 'decimal', precision: 14, scale: 2 }) amount!: string;
  @Column({ type: 'enum', enum: OPTICAL_PAYMENT_METHODS }) method!: OpticalPaymentMethod;
  @Column({ type: 'varchar', length: 80, nullable: true }) reference!: string | null;
  @Column({ name: 'paid_at', type: 'timestamp', precision: 6, default: () => 'CURRENT_TIMESTAMP(6)' }) paidAt!: Date;
  @Column({ name: 'received_by_user_id', type: 'int', unsigned: true, nullable: true }) receivedByUserId!: number | null;
}
