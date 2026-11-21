import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export const OPTICAL_PRODUCT_TYPES = ['frame', 'lens', 'contact_lens', 'solution', 'accessory'] as const;
export type OpticalProductType = (typeof OPTICAL_PRODUCT_TYPES)[number];

@Entity({ name: 'optical_products' })
@Index('uq_optical_products_code', ['code'], { unique: true })
export class OpticalProduct {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ type: 'varchar', length: 40 }) code!: string;
  @Column({ type: 'varchar', length: 160 }) name!: string;
  @Column({ name: 'product_type', type: 'enum', enum: OPTICAL_PRODUCT_TYPES }) productType!: OpticalProductType;
  @Column({ type: 'varchar', length: 80, nullable: true }) brand!: string | null;
  @Column({ type: 'varchar', length: 120, nullable: true }) manufacturer!: string | null;
  @Column({ type: 'varchar', length: 40, nullable: true }) colour!: string | null;
  @Column({ type: 'varchar', length: 40, nullable: true }) size!: string | null;
  @Column({ name: 'lens_index', type: 'varchar', length: 20, nullable: true }) lensIndex!: string | null;
  @Column({ type: 'varchar', length: 255, nullable: true }) attributes!: string | null;
  @Column({ name: 'retail_price', type: 'decimal', precision: 14, scale: 2 }) retailPrice!: string;
  @Column({ name: 'reorder_level', type: 'int', unsigned: true, default: 0 }) reorderLevel!: number;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
  @Column({ name: 'created_by_user_id', type: 'int', unsigned: true, nullable: true }) createdByUserId!: number | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
