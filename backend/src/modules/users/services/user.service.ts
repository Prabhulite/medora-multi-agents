import bcrypt from 'bcryptjs';
import { AppDataSource } from '../../../config/data-source.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../../shared/errors/AppError.js';
import { departmentRepository } from '../../departments/repositories/department.repository.js';
import { roleRepository } from '../../roles/repositories/role.repository.js';
import { userRepository } from '../repositories/user.repository.js';
import type { CreateUserInput, UpdateUserInput } from '../validators/user.validators.js';

function toPublicUser(user: Awaited<ReturnType<typeof userRepository.findById>>) {
  if (!user) return null;

  return {
    id: user.id,
    employeeId: user.employeeId,
    username: user.username,
    email: user.email,
    fullName: user.fullName,
    mobileNumber: user.mobileNumber,
    gender: user.gender,
    designation: user.designation,
    departmentId: user.departmentId,
    departmentName: user.departmentName,
    departmentCode: user.departmentCode,
    isActive: user.isActive,
    isSuperAdmin: user.isSuperAdmin,
    lastLoginAt: user.lastLoginAt,
    createdById: user.createdById,
    createdByName: user.createdByName,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    roleIds: user.roleIds,
    roleCodes: user.roleCodes,
    roleNames: user.roleNames,
  };
}

async function assertValidRoles(roleIds: number[]): Promise<void> {
  const roles = await roleRepository.findActiveByIds(roleIds);
  if (roles.length !== roleIds.length) {
    throw new ValidationError('One or more roles are invalid or inactive');
  }
}

async function assertValidDepartment(departmentId: number): Promise<void> {
  const department = await departmentRepository.findActiveById(departmentId);
  if (!department) {
    throw new ValidationError('Department is invalid or inactive');
  }
}

/** Next free employee ID: EMP-0001, EMP-0002, ... (continues after the highest EMP- number already used). */
async function nextEmployeeId(): Promise<string> {
  const [row] = await AppDataSource.query("SELECT MAX(CAST(SUBSTRING(employee_id, 5) AS UNSIGNED)) AS n FROM users WHERE employee_id REGEXP '^EMP-[0-9]+$'");
  let n = Number(row?.n ?? 0) + 1;
  let id = `EMP-${String(n).padStart(4, '0')}`;
  while (await userRepository.existsByEmployeeId(id)) { n += 1; id = `EMP-${String(n).padStart(4, '0')}`; }
  return id;
}

/** Username from a person's name: "Dr. Ravi  Kumar" → ravi.kumar; a number is added if it is taken (ravi.kumar2). */
async function usernameFromName(fullName: string): Promise<string> {
  const base = fullName.toLowerCase()
    .replace(/^\s*(dr|mr|mrs|ms|miss|prof)\.?\s+/, '')
    .normalize('NFKD').replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '').replace(/\.{2,}/g, '.')
    .slice(0, 60) || 'user';
  const padded = base.length >= 3 ? base : `${base}.user`;
  let candidate = padded; let n = 1;
  while (await userRepository.existsByUsername(candidate)) { n += 1; candidate = `${padded}${n}`; }
  return candidate;
}

/** First password: username + last 4 digits of the mobile (ravi.kumar4821); longer digits if still under 8 characters. */
function firstPassword(username: string, mobileNumber: string): string {
  const digits = mobileNumber.replace(/\D/g, '');
  // A short username (e.g. "anu") takes more of the mobile's digits so the password reaches 8 characters.
  const count = Math.max(4, 8 - username.length);
  return `${username}${digits.slice(-count).padStart(count, '0')}`;
}

export const userService = {
  nextEmployeeId,
  usernameFromName,
  async list() {
    const users = await userRepository.findAll();
    return users.map((user) => toPublicUser(user));
  },

  async getById(id: number) {
    const user = await userRepository.findById(id);
    if (!user) {
      throw new NotFoundError('User not found');
    }
    return toPublicUser(user);
  },

  async create(input: CreateUserInput, actorId: number) {
    const username = input.username || await usernameFromName(input.fullName);
    if (input.username && await userRepository.existsByUsername(input.username)) {
      throw new ConflictError('Username already exists');
    }
    const generatedPassword = input.password ? null : firstPassword(username, input.mobileNumber);

    const employeeId = input.employeeId || await nextEmployeeId();
    if (await userRepository.existsByEmployeeId(employeeId)) {
      throw new ConflictError('Employee ID already exists');
    }

    if (input.email && (await userRepository.existsByEmail(input.email))) {
      throw new ConflictError('Email already exists');
    }

    await assertValidDepartment(input.departmentId);
    await assertValidRoles(input.roleIds);

    const passwordHash = await bcrypt.hash(input.password ?? generatedPassword!, 12);
    const user = await userRepository.create({
      employeeId,
      username,
      email: input.email,
      fullName: input.fullName,
      mobileNumber: input.mobileNumber,
      gender: input.gender,
      designation: input.designation,
      departmentId: input.departmentId,
      passwordHash,
      isActive: input.isActive,
      createdById: actorId,
      roleIds: input.roleIds,
    });

    // The generated first password is returned once, to the admin creating the account, so it can be handed over.
    return generatedPassword ? { ...toPublicUser(user), initialPassword: generatedPassword } : toPublicUser(user);
  },

  async update(id: number, input: UpdateUserInput, actorId: number) {
    const existing = await userRepository.findById(id);
    if (!existing) {
      throw new NotFoundError('User not found');
    }

    if (existing.isSuperAdmin && input.isActive === false) {
      throw new ForbiddenError('Super admin cannot be deactivated');
    }

    if (existing.isSuperAdmin && input.roleIds) {
      throw new ForbiddenError('Super admin roles cannot be changed from this endpoint');
    }

    if (input.employeeId && (await userRepository.existsByEmployeeId(input.employeeId, id))) {
      throw new ConflictError('Employee ID already exists');
    }

    if (input.email && (await userRepository.existsByEmail(input.email, id))) {
      throw new ConflictError('Email already exists');
    }

    if (input.departmentId) {
      await assertValidDepartment(input.departmentId);
    }

    if (input.roleIds) {
      await assertValidRoles(input.roleIds);
    }

    if (id === actorId && input.isActive === false) {
      throw new ForbiddenError('You cannot deactivate your own account');
    }

    const passwordHash = input.password
      ? await bcrypt.hash(input.password, 12)
      : undefined;

    const updated = await userRepository.update(id, {
      employeeId: input.employeeId,
      email: input.email,
      fullName: input.fullName,
      mobileNumber: input.mobileNumber,
      gender: input.gender,
      designation: input.designation,
      departmentId: input.departmentId,
      isActive: input.isActive,
      passwordHash,
      roleIds: input.roleIds,
    });

    return toPublicUser(updated);
  },

  async remove(id: number, actorId: number) {
    if (id === actorId) {
      throw new ForbiddenError('You cannot delete your own account');
    }

    const existing = await userRepository.findById(id);
    if (!existing) {
      throw new NotFoundError('User not found');
    }

    if (existing.isSuperAdmin) {
      throw new ForbiddenError('Super admin cannot be deleted');
    }

    const deleted = await userRepository.delete(id);
    if (!deleted) {
      throw new NotFoundError('User not found');
    }
  },
};
