import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'doctor_fee_payout_lines' })
@Index('uq_doctor_fee_payout_lines_entry', ['payoutId', 'entryId'], { unique: true })
export class DoctorFeePayoutLine {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'payout_id', type: 'int', unsigned: true }) payoutId!: number;
  @Column({ name: 'entry_id', type: 'int', unsigned: true }) entryId!: number;
  @Column({ type: 'decimal', precision: 14, scale: 2 }) amount!: string;
}
