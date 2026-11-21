import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type CashMethod = 'cash' | 'cheque' | 'card' | 'slip';
export const CASH_METHODS: CashMethod[] = ['cash', 'cheque', 'card', 'slip'];

/** A cash drawer / float held in custody by one user. Balances are a cache of the ledger, updated in the same transaction. */
@Entity({ name: 'cash_drawers' })
@Index('uq_cash_drawers_code', ['code'], { unique: true })
export class CashDrawer {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ type: 'varchar', length: 40 }) code!: string;
  @Column({ type: 'varchar', length: 120 }) name!: string;
  @Column({ type: 'varchar', length: 120, nullable: true }) location!: string | null;
  @Column({ name: 'custodian_user_id', type: 'int', unsigned: true, nullable: true }) custodianUserId!: number | null;
  @Column({ type: 'enum', enum: ['active', 'inactive'], default: 'active' }) status!: 'active' | 'inactive';
  @Column({ name: 'cash_balance', type: 'decimal', precision: 14, scale: 2, default: 0 }) cashBalance!: string;
  @Column({ name: 'cheque_balance', type: 'decimal', precision: 14, scale: 2, default: 0 }) chequeBalance!: string;
  @Column({ name: 'card_balance', type: 'decimal', precision: 14, scale: 2, default: 0 }) cardBalance!: string;
  @Column({ name: 'slip_balance', type: 'decimal', precision: 14, scale: 2, default: 0 }) slipBalance!: string;
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
