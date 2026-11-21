import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

export type StoreMovementType = 'grn' | 'grn_cancel' | 'purchase_return' | 'issue' | 'issue_cancel' | 'issue_return' | 'transfer_out' | 'transfer_in' | 'transfer_cancel' | 'adjustment';
export const STORE_MOVEMENT_TYPES: StoreMovementType[] = ['grn', 'grn_cancel', 'purchase_return', 'issue', 'issue_cancel', 'issue_return', 'transfer_out', 'transfer_in', 'transfer_cancel', 'adjustment'];

@Entity({ name: 'store_stock_ledger' })
export class StoreStockLedger {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'store_id', type: 'int', unsigned: true }) storeId!: number;
  @Column({ name: 'item_id', type: 'int', unsigned: true }) itemId!: number;
  @Column({ name: 'batch_id', type: 'int', unsigned: true }) batchId!: number;
  @Column({ name: 'movement_type', type: 'enum', enum: STORE_MOVEMENT_TYPES }) movementType!: StoreMovementType;
  @Column({ name: 'reference_type', type: 'varchar', length: 30 }) referenceType!: string;
  @Column({ name: 'reference_id', type: 'int', unsigned: true }) referenceId!: number;
  @Column({ name: 'reference_number', type: 'varchar', length: 40 }) referenceNumber!: string;
  @Column({ name: 'qty_in', type: 'int', unsigned: true, default: 0 }) qtyIn!: number;
  @Column({ name: 'qty_out', type: 'int', unsigned: true, default: 0 }) qtyOut!: number;
  @Column({ name: 'balance_after', type: 'int', unsigned: true }) balanceAfter!: number;
  @Column({ name: 'unit_cost', type: 'decimal', precision: 14, scale: 2 }) unitCost!: string;
  @Column({ name: 'movement_date', type: 'date' }) movementDate!: string;
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
}
