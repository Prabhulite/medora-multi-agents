import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  JoinTable,
  ManyToMany,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Department } from './Department.js';
import { Role } from './Role.js';

export type UserGender = 'male' | 'female' | 'other' | null;

@Entity({ name: 'users' })
export class User {
  @PrimaryGeneratedColumn({ unsigned: true })
  id!: number;

  @Column({ name: 'employee_id', type: 'varchar', length: 40, unique: true, nullable: true })
  employeeId!: string | null;

  @Column({ type: 'varchar', length: 80, unique: true })
  username!: string;

  @Column({ type: 'varchar', length: 160, unique: true, nullable: true })
  email!: string | null;

  @Column({ name: 'password_hash', type: 'varchar', length: 255 })
  passwordHash!: string;

  @Column({ name: 'session_version', type: 'int', unsigned: true, default: 1 })
  sessionVersion!: number;

  @Column({ name: 'full_name', type: 'varchar', length: 160 })
  fullName!: string;

  @Column({ name: 'mobile_number', type: 'varchar', length: 20, nullable: true })
  mobileNumber!: string | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  gender!: UserGender;

  @Column({ type: 'varchar', length: 120, nullable: true })
  designation!: string | null;

  @Column({ name: 'department_id', type: 'int', unsigned: true, nullable: true })
  departmentId!: number | null;

  @ManyToOne(() => Department, (department) => department.users, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({ name: 'department_id' })
  department!: Department | null;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive!: boolean;

  @Column({ name: 'is_super_admin', type: 'boolean', default: false })
  isSuperAdmin!: boolean;

  @Column({ name: 'created_by', type: 'int', unsigned: true, nullable: true })
  createdById!: number | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by' })
  createdBy!: User | null;

  @Column({ name: 'last_login_at', type: 'timestamp', nullable: true })
  lastLoginAt!: Date | null;

  /** Authenticator-app secret, encrypted (see shared/utils/totp.ts). Never sent to the browser after setup. */
  @Column({ name: 'totp_secret', type: 'varchar', length: 255, nullable: true, select: false })
  totpSecret!: string | null;

  /** Set when two-step sign-in is on. */
  @Column({ name: 'totp_enabled_at', type: 'timestamp', nullable: true })
  totpEnabledAt!: Date | null;

  @Column({ name: 'totp_last_counter', type: 'bigint', unsigned: true, nullable: true, select: false })
  totpLastCounter!: string | null;

  /** JSON array of SHA-256 hashes of unused recovery codes. */
  @Column({ name: 'totp_recovery_codes', type: 'text', nullable: true, select: false })
  totpRecoveryCodes!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp' })
  updatedAt!: Date;

  @ManyToMany(() => Role, (role) => role.users, {
    cascade: false,
    eager: false,
  })
  @JoinTable({
    name: 'user_roles',
    joinColumn: { name: 'user_id', referencedColumnName: 'id' },
    inverseJoinColumn: { name: 'role_id', referencedColumnName: 'id' },
  })
  roles!: Role[];

  toJSON() {
    const { passwordHash: _passwordHash, sessionVersion: _sessionVersion, ...publicFields } = this;
    return publicFields;
  }
}
