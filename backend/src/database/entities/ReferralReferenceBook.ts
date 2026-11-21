import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type ReferralReferenceBookStatus = 'active' | 'closed' | 'cancelled';

@Entity({ name: 'referral_reference_books' })
@Index('uq_referral_reference_books_partner_book', ['partnerId', 'bookNumber'], { unique: true })
export class ReferralReferenceBook {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'partner_id', type: 'int', unsigned: true }) partnerId!: number;
  @Column({ name: 'book_number', type: 'varchar', length: 40 }) bookNumber!: string;
  @Column({ name: 'start_number', type: 'int', unsigned: true }) startNumber!: number;
  @Column({ name: 'end_number', type: 'int', unsigned: true }) endNumber!: number;
  @Column({ name: 'issued_on', type: 'date' }) issuedOn!: string;
  @Column({ type: 'enum', enum: ['active', 'closed', 'cancelled'], default: 'active' }) status!: ReferralReferenceBookStatus;
  @Column({ type: 'varchar', length: 500, nullable: true }) notes!: string | null;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
