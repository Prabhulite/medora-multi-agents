import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'store_request_lines' })
export class StoreRequestLine {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'request_id', type: 'int', unsigned: true }) requestId!: number;
  @Column({ name: 'item_id', type: 'int', unsigned: true }) itemId!: number;
  @Column({ name: 'requested_qty', type: 'int', unsigned: true }) requestedQty!: number;
  @Column({ name: 'issued_qty', type: 'int', unsigned: true, default: 0 }) issuedQty!: number;
}
