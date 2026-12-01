import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'vaccines' })
export class Vaccine {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ type: 'varchar', length: 40, unique: true }) code!: string;
  @Column({ type: 'varchar', length: 160 }) name!: string;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
  /** Charge per dose; null when not set (staff enter it on the bill). */
  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true, transformer: { to: (v: number | null | undefined) => v ?? null, from: (v: string | null) => (v === null ? null : Number(v)) } }) price!: number | null;
}
