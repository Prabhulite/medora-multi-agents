import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'hr_employee_components' })
@Index('uq_hr_employee_components', ['employeeId', 'componentId'], { unique: true })
export class HrEmployeeComponent {
  @PrimaryGeneratedColumn({ unsigned: true }) id!: number;
  @Column({ name: 'employee_id', type: 'int', unsigned: true }) employeeId!: number;
  @Column({ name: 'component_id', type: 'int', unsigned: true }) componentId!: number;
  @Column({ type: 'decimal', precision: 14, scale: 2, nullable: true }) amount!: string | null;
  @Column({ type: 'decimal', precision: 7, scale: 4, nullable: true }) percentage!: string | null;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp', precision: 6 }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', precision: 6 }) updatedAt!: Date;
}
