import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'ward_medicine_request_lines' })
@Index('idx_ward_medicine_request_lines_request', ['requestId'])
export class WardMedicineRequestLine {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'request_id', type: 'int', unsigned: true }) requestId!: number;
  @Column({ name: 'medication_id', type: 'int', unsigned: true }) medicationId!: number;
  @Column({ name: 'requested_quantity', type: 'int', unsigned: true }) requestedQuantity!: number;
  @Column({ name: 'issued_quantity', type: 'int', unsigned: true, default: 0 }) issuedQuantity!: number;
  @Column({ name: 'returned_quantity', type: 'int', unsigned: true, default: 0 }) returnedQuantity!: number;
  @Column({ type: 'varchar', length: 255, nullable: true }) instructions!: string | null;
}
