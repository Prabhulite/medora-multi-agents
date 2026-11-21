import { Brackets, In, type EntityManager } from 'typeorm';
import { AppDataSource } from '../../config/data-source.js';
import { Department } from '../../database/entities/Department.js';
import { HrAttendance } from '../../database/entities/HrAttendance.js';
import { HrEmployee } from '../../database/entities/HrEmployee.js';
import { HrLeaveEntitlement } from '../../database/entities/HrLeaveEntitlement.js';
import { HrLeaveRequest } from '../../database/entities/HrLeaveRequest.js';
import { HrLeaveType } from '../../database/entities/HrLeaveType.js';
import { HrSetting } from '../../database/entities/HrSetting.js';
import { User } from '../../database/entities/User.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import { nextSequenceNumber } from '../patients/services/number-sequence.service.js';
import { findEmployee, inclusiveDays, isDuplicate, loadSettings, normTime, num, toMinutes } from './hr.common.js';
import type {
  AttendanceImport, AttendanceInput, AttendanceListQuery, AttendanceReportQuery, EmployeeInput, EmployeeListQuery, EmployeeUpdate, EntitlementInput,
  LeaveBalanceQuery, LeaveListQuery, LeaveRequestInput, LeaveTypeInput, LeaveTypeUpdate, SettingsInput,
} from './hr.validators.js';

const employeeRepo = () => AppDataSource.getRepository(HrEmployee);
const attendanceRepo = () => AppDataSource.getRepository(HrAttendance);
const leaveTypeRepo = () => AppDataSource.getRepository(HrLeaveType);
const leaveRepo = () => AppDataSource.getRepository(HrLeaveRequest);

const PAY_FIELDS = ['basicSalary', 'bankName', 'bankBranch', 'bankAccountNo'] as const;

async function departmentNames(ids: Array<number | null>) {
  const unique = [...new Set(ids.filter((v): v is number => v != null))];
  if (!unique.length) return new Map<number, string>();
  return new Map((await AppDataSource.getRepository(Department).findBy({ id: In(unique) })).map((d) => [d.id, d.name]));
}
async function userNames(ids: Array<number | null>) {
  const unique = [...new Set(ids.filter((v): v is number => v != null))];
  if (!unique.length) return new Map<number, string>();
  return new Map((await AppDataSource.getRepository(User).find({ where: { id: In(unique) }, select: { id: true, fullName: true, username: true } })).map((u) => [u.id, `${u.fullName} (${u.username})`]));
}
function serializeEmployee(e: HrEmployee, canSeePay: boolean, departments: Map<number, string>, users: Map<number, string>) {
  const out: Record<string, unknown> = { ...e, basicSalary: Number(e.basicSalary), departmentName: e.departmentId ? departments.get(e.departmentId) ?? null : null, userName: e.userId ? users.get(e.userId) ?? null : null };
  if (!canSeePay) for (const f of PAY_FIELDS) delete out[f];
  return out;
}
const serializeAttendance = (a: HrAttendance) => ({ ...a });
const serializeLeaveType = (t: HrLeaveType) => ({ ...t, yearlyEntitlement: num(t.yearlyEntitlement) });
const serializeLeave = (r: HrLeaveRequest) => ({ ...r, days: Number(r.days) });

async function assertEmployeeRefs(input: { departmentId?: number | null; userId?: number | null }, employeeId?: number) {
  if (input.departmentId != null && !(await AppDataSource.getRepository(Department).existsBy({ id: input.departmentId }))) throw new ValidationError('Department not found');
  if (input.userId != null) {
    if (!(await AppDataSource.getRepository(User).existsBy({ id: input.userId }))) throw new ValidationError('User account not found');
    const linked = await employeeRepo().findOneBy({ userId: input.userId });
    if (linked && linked.id !== employeeId) throw new ConflictError(`User account is already linked to employee ${linked.employeeCode}`);
  }
}
function assertEmployeeState(e: HrEmployee) {
  if (e.resignDate && e.resignDate < e.joinDate) throw new ValidationError('Resign date cannot precede join date');
  if (e.status === 'resigned' && !e.resignDate) throw new ValidationError('Resigned employees need a resign date');
  if (e.status !== 'resigned' && e.resignDate) throw new ValidationError('Set status to resigned when recording a resign date');
}

// ---------- attendance computation ----------
type AttendanceFields = Pick<AttendanceInput, 'workDate' | 'status' | 'checkIn' | 'checkOut' | 'expectedStart' | 'expectedEnd' | 'remarks'>;
function computeAttendance(input: AttendanceFields, settings: HrSetting, employee: HrEmployee) {
  if (input.workDate < employee.joinDate) throw new ValidationError(`Work date precedes ${employee.employeeCode} join date`);
  if (employee.resignDate && input.workDate > employee.resignDate) throw new ValidationError(`Work date is after ${employee.employeeCode} resign date`);
  const expectedStart = normTime(input.expectedStart ?? settings.workStartTime);
  const expectedEnd = normTime(input.expectedEnd ?? settings.workEndTime);
  if (toMinutes(expectedEnd) <= toMinutes(expectedStart)) throw new ValidationError('Expected end time must be after expected start time');
  const base = { workDate: input.workDate, status: input.status, expectedStart, expectedEnd, remarks: input.remarks || null, checkIn: null as string | null, checkOut: null as string | null, isLate: false, isEarlyOut: false, lateMinutes: 0, earlyMinutes: 0, workedMinutes: 0 };
  if (input.status !== 'present') {
    if (input.checkIn || input.checkOut) throw new ValidationError('Check-in/out times are only recorded for present status');
    return base;
  }
  if (!input.checkIn) throw new ValidationError('Check-in time is required for present status');
  const inMin = toMinutes(input.checkIn);
  base.checkIn = normTime(input.checkIn);
  base.lateMinutes = Math.max(0, inMin - toMinutes(expectedStart));
  base.isLate = base.lateMinutes > settings.lateGraceMinutes;
  if (input.checkOut) {
    const outMin = toMinutes(input.checkOut);
    if (outMin <= inMin) throw new ValidationError('Check-out must be after check-in (overnight shifts are not supported)');
    base.checkOut = normTime(input.checkOut);
    base.earlyMinutes = Math.max(0, toMinutes(expectedEnd) - outMin);
    base.isEarlyOut = base.earlyMinutes > settings.earlyGraceMinutes;
    base.workedMinutes = outMin - inMin;
  }
  return base;
}

// ---------- leave helpers ----------
async function entitlementFor(manager: EntityManager, employeeId: number, type: HrLeaveType, year: number) {
  const override = await manager.getRepository(HrLeaveEntitlement).findOneBy({ employeeId, leaveTypeId: type.id, year });
  if (override) return Number(override.days);
  return type.yearlyEntitlement == null ? null : Number(type.yearlyEntitlement);
}
async function usedDays(manager: EntityManager, employeeId: number, leaveTypeId: number, year: number, statuses: string[], excludeId?: number) {
  const qb = manager.getRepository(HrLeaveRequest).createQueryBuilder('r').select('COALESCE(SUM(r.days),0)', 'total')
    .where('r.employee_id = :employeeId', { employeeId }).andWhere('r.leave_type_id = :leaveTypeId', { leaveTypeId })
    .andWhere('r.from_date BETWEEN :s AND :e', { s: `${year}-01-01`, e: `${year}-12-31` }).andWhere('r.status IN (:...statuses)', { statuses });
  if (excludeId) qb.andWhere('r.id <> :excludeId', { excludeId });
  return Number((await qb.getRawOne<{ total: string }>())?.total ?? 0);
}
async function assertNoPayrollLock(manager: EntityManager, r: HrLeaveRequest, type: HrLeaveType) {
  if (type.isPaid) return;
  const locked = await manager.query(`SELECT period FROM hr_payroll_runs WHERE status IN ('approved','paid') AND period_start <= ? AND period_end >= ? LIMIT 1`, [r.toDate, r.fromDate]);
  if (locked.length) throw new ConflictError(`Payroll for ${locked[0].period} is already approved; no-pay leave in that month cannot change`);
}

export const hrService = {
  // ---------- settings ----------
  async getSettings() { return loadSettings(); },
  async updateSettings(input: SettingsInput, userId: number) {
    const settings = await loadSettings();
    Object.assign(settings, input, { updatedByUserId: userId });
    if (input.workStartTime) settings.workStartTime = normTime(input.workStartTime);
    if (input.workEndTime) settings.workEndTime = normTime(input.workEndTime);
    if (toMinutes(settings.workEndTime) <= toMinutes(settings.workStartTime)) throw new ValidationError('Work end time must be after work start time');
    return AppDataSource.getRepository(HrSetting).save(settings);
  },

  // ---------- employees ----------
  async listEmployees(query: EmployeeListQuery, canSeePay: boolean) {
    const qb = employeeRepo().createQueryBuilder('e').orderBy('e.employee_code', 'ASC').take(500);
    if (query.status) qb.andWhere('e.status = :status', { status: query.status });
    if (query.departmentId) qb.andWhere('e.department_id = :departmentId', { departmentId: query.departmentId });
    if (query.search) qb.andWhere(new Brackets((w) => { w.where('e.employee_code LIKE :s', { s: `%${query.search}%` }).orWhere('e.full_name LIKE :s').orWhere('e.designation LIKE :s').orWhere('e.national_id LIKE :s'); }));
    const rows = await qb.getMany();
    const [departments, users] = await Promise.all([departmentNames(rows.map((r) => r.departmentId)), userNames(rows.map((r) => r.userId))]);
    return rows.map((e) => serializeEmployee(e, canSeePay, departments, users));
  },
  async getEmployee(id: number, canSeePay: boolean) {
    const e = await findEmployee(id);
    const [departments, users] = await Promise.all([departmentNames([e.departmentId]), userNames([e.userId])]);
    return serializeEmployee(e, canSeePay, departments, users);
  },
  async createEmployee(input: EmployeeInput, userId: number) {
    if (await employeeRepo().findOneBy({ employeeCode: input.employeeCode })) throw new ConflictError('Employee code already exists');
    await assertEmployeeRefs(input);
    const e = employeeRepo().create({
      employeeCode: input.employeeCode, fullName: input.fullName, userId: input.userId ?? null, nationalId: input.nationalId || null, phone: input.phone || null, email: input.email || null,
      departmentId: input.departmentId ?? null, designation: input.designation || null, employmentType: input.employmentType, joinDate: input.joinDate, resignDate: null,
      bankName: input.bankName || null, bankBranch: input.bankBranch || null, bankAccountNo: input.bankAccountNo || null, basicSalary: input.basicSalary.toFixed(2),
      epfNo: input.epfNo || null, etfNo: input.etfNo || null, status: 'active', notes: input.notes || null, createdByUserId: userId,
    });
    try { await employeeRepo().save(e); } catch (error) { if (isDuplicate(error)) throw new ConflictError('Employee code or user link already exists'); throw error; }
    return this.getEmployee(e.id, true);
  },
  async updateEmployee(id: number, input: EmployeeUpdate, canSeePay: boolean) {
    const e = await findEmployee(id);
    if (!canSeePay && PAY_FIELDS.some((f) => input[f] !== undefined)) throw new ValidationError('Salary and bank details need payroll.view permission');
    await assertEmployeeRefs({ departmentId: input.departmentId, userId: input.userId }, id);
    const { basicSalary, ...rest } = input;
    for (const [k, v] of Object.entries(rest)) if (v !== undefined) (e as unknown as Record<string, unknown>)[k] = typeof v === 'string' && v === '' ? null : v;
    if (basicSalary !== undefined) e.basicSalary = basicSalary.toFixed(2);
    if (input.status && input.status !== 'resigned' && input.resignDate === undefined) e.resignDate = null;
    assertEmployeeState(e);
    try { await employeeRepo().save(e); } catch (error) { if (isDuplicate(error)) throw new ConflictError('User account is already linked to another employee'); throw error; }
    return this.getEmployee(id, canSeePay);
  },

  // ---------- attendance ----------
  async listAttendance(query: AttendanceListQuery) {
    const qb = attendanceRepo().createQueryBuilder('a').innerJoin(HrEmployee, 'e', 'e.id = a.employee_id')
      .addSelect('e.employee_code', 'employeeCode').addSelect('e.full_name', 'employeeName')
      .orderBy('a.work_date', 'DESC').addOrderBy('e.employee_code', 'ASC').limit(500);
    if (query.from) qb.andWhere('a.work_date >= :from', { from: query.from });
    if (query.to) qb.andWhere('a.work_date <= :to', { to: query.to });
    if (query.employeeId) qb.andWhere('a.employee_id = :employeeId', { employeeId: query.employeeId });
    if (query.departmentId) qb.andWhere('e.department_id = :departmentId', { departmentId: query.departmentId });
    if (query.status) qb.andWhere('a.status = :status', { status: query.status });
    if (query.flag === 'late') qb.andWhere('a.is_late = 1');
    if (query.flag === 'early') qb.andWhere('a.is_early_out = 1');
    if (query.flag === 'late_or_early') qb.andWhere('(a.is_late = 1 OR a.is_early_out = 1)');
    const { entities, raw } = await qb.getRawAndEntities<{ employeeCode: string; employeeName: string; a_id: number }>();
    const names = new Map(raw.map((r) => [Number(r.a_id), r]));
    return entities.map((a) => ({ ...serializeAttendance(a), employeeCode: names.get(a.id)?.employeeCode ?? null, employeeName: names.get(a.id)?.employeeName ?? null }));
  },
  async recordAttendance(input: AttendanceInput, userId: number) {
    const employee = await findEmployee(input.employeeId);
    const computed = computeAttendance(input, await loadSettings(), employee);
    if (await attendanceRepo().existsBy({ employeeId: employee.id, workDate: input.workDate })) throw new ConflictError(`Attendance for ${employee.employeeCode} on ${input.workDate} is already recorded; edit it instead`);
    try { return serializeAttendance(await attendanceRepo().save(attendanceRepo().create({ ...computed, employeeId: employee.id, source: 'manual', createdByUserId: userId }))); }
    catch (error) { if (isDuplicate(error)) throw new ConflictError('Attendance already recorded for that date'); throw error; }
  },
  async updateAttendance(id: number, input: Partial<AttendanceInput>) {
    const record = await attendanceRepo().findOneBy({ id });
    if (!record) throw new NotFoundError('Attendance record not found');
    const employee = await findEmployee(record.employeeId);
    const merged = {
      workDate: record.workDate, status: input.status ?? record.status, checkIn: input.checkIn !== undefined ? input.checkIn : record.checkIn, checkOut: input.checkOut !== undefined ? input.checkOut : record.checkOut,
      expectedStart: input.expectedStart ?? record.expectedStart, expectedEnd: input.expectedEnd ?? record.expectedEnd, remarks: input.remarks !== undefined ? input.remarks : record.remarks,
    };
    if (merged.status !== 'present' && input.checkIn === undefined && input.checkOut === undefined) { merged.checkIn = null; merged.checkOut = null; }
    Object.assign(record, computeAttendance(merged, await loadSettings(), employee));
    return serializeAttendance(await attendanceRepo().save(record));
  },
  async importAttendance(input: AttendanceImport, userId: number) {
    return AppDataSource.transaction(async (manager) => {
      const settings = await loadSettings(manager);
      const codes = [...new Set(input.rows.map((r) => r.employeeCode))];
      const employees = new Map((await manager.getRepository(HrEmployee).findBy({ employeeCode: In(codes) })).map((e) => [e.employeeCode, e]));
      const seen = new Set<string>();
      const errors: Array<{ index: number; employeeCode: string; workDate: string; message: string }> = [];
      let created = 0; let updated = 0;
      for (const [index, row] of input.rows.entries()) {
        const fail = (message: string) => errors.push({ index, employeeCode: row.employeeCode, workDate: row.workDate, message });
        const employee = employees.get(row.employeeCode);
        if (!employee) { fail('Unknown employee code'); continue; }
        const key = `${employee.id}|${row.workDate}`;
        if (seen.has(key)) { fail('Duplicate row for the same employee and date in this import'); continue; }
        seen.add(key);
        let computed;
        try { computed = computeAttendance(row, settings, employee); } catch (error) { fail((error as Error).message); continue; }
        const existing = await manager.getRepository(HrAttendance).createQueryBuilder('a').setLock('pessimistic_write').where('a.employee_id = :id AND a.work_date = :d', { id: employee.id, d: row.workDate }).getOne();
        if (existing && !input.overwrite) { fail('Attendance already recorded (enable overwrite to replace)'); continue; }
        if (existing) { Object.assign(existing, computed, { source: 'import' }); await manager.save(existing); updated += 1; }
        else { await manager.save(manager.getRepository(HrAttendance).create({ ...computed, employeeId: employee.id, source: 'import', createdByUserId: userId })); created += 1; }
      }
      return { received: input.rows.length, created, updated, skipped: errors.length, errors };
    });
  },

  // ---------- leave types / entitlements ----------
  async listLeaveTypes() { return (await leaveTypeRepo().find({ order: { code: 'ASC' } })).map(serializeLeaveType); },
  async createLeaveType(input: LeaveTypeInput) {
    if (await leaveTypeRepo().findOneBy({ code: input.code })) throw new ConflictError('Leave type code already exists');
    try { return serializeLeaveType(await leaveTypeRepo().save(leaveTypeRepo().create({ ...input, yearlyEntitlement: input.yearlyEntitlement == null ? null : input.yearlyEntitlement.toFixed(2) }))); }
    catch (error) { if (isDuplicate(error)) throw new ConflictError('Leave type code already exists'); throw error; }
  },
  async updateLeaveType(id: number, input: LeaveTypeUpdate) {
    const type = await leaveTypeRepo().findOneBy({ id });
    if (!type) throw new NotFoundError('Leave type not found');
    const { yearlyEntitlement, ...rest } = input;
    Object.assign(type, rest);
    if (yearlyEntitlement !== undefined) type.yearlyEntitlement = yearlyEntitlement == null ? null : yearlyEntitlement.toFixed(2);
    return serializeLeaveType(await leaveTypeRepo().save(type));
  },
  async setEntitlement(input: EntitlementInput, userId: number) {
    await findEmployee(input.employeeId);
    if (!(await leaveTypeRepo().existsBy({ id: input.leaveTypeId }))) throw new NotFoundError('Leave type not found');
    const repo = AppDataSource.getRepository(HrLeaveEntitlement);
    const existing = await repo.findOneBy({ employeeId: input.employeeId, leaveTypeId: input.leaveTypeId, year: input.year });
    const row = existing ?? repo.create({ employeeId: input.employeeId, leaveTypeId: input.leaveTypeId, year: input.year });
    row.days = input.days.toFixed(2); row.updatedByUserId = userId;
    const saved = await repo.save(row);
    return { ...saved, days: Number(saved.days) };
  },

  // ---------- leave requests ----------
  async listLeave(query: LeaveListQuery) {
    const qb = leaveRepo().createQueryBuilder('r').innerJoin(HrEmployee, 'e', 'e.id = r.employee_id').innerJoin(HrLeaveType, 't', 't.id = r.leave_type_id')
      .addSelect('e.employee_code', 'employeeCode').addSelect('e.full_name', 'employeeName').addSelect('t.name', 'leaveTypeName').addSelect('t.is_paid', 'leaveTypePaid')
      .orderBy('r.from_date', 'DESC').addOrderBy('r.id', 'DESC').limit(500);
    if (query.status) qb.andWhere('r.status = :status', { status: query.status });
    if (query.employeeId) qb.andWhere('r.employee_id = :employeeId', { employeeId: query.employeeId });
    if (query.leaveTypeId) qb.andWhere('r.leave_type_id = :leaveTypeId', { leaveTypeId: query.leaveTypeId });
    if (query.from) qb.andWhere('r.to_date >= :from', { from: query.from });
    if (query.to) qb.andWhere('r.from_date <= :to', { to: query.to });
    if (query.search) qb.andWhere(new Brackets((w) => { w.where('r.request_no LIKE :s', { s: `%${query.search}%` }).orWhere('e.employee_code LIKE :s').orWhere('e.full_name LIKE :s'); }));
    const { entities, raw } = await qb.getRawAndEntities<{ r_id: number; employeeCode: string; employeeName: string; leaveTypeName: string; leaveTypePaid: number }>();
    const extra = new Map(raw.map((x) => [Number(x.r_id), x]));
    return entities.map((r) => { const x = extra.get(r.id); return { ...serializeLeave(r), employeeCode: x?.employeeCode ?? null, employeeName: x?.employeeName ?? null, leaveTypeName: x?.leaveTypeName ?? null, leaveTypePaid: Boolean(Number(x?.leaveTypePaid ?? 1)) }; });
  },
  async createLeave(input: LeaveRequestInput, userId: number) {
    return AppDataSource.transaction(async (manager) => {
      const employee = await findEmployee(input.employeeId, manager, true);
      if (employee.status !== 'active') throw new ConflictError(`Employee ${employee.employeeCode} is ${employee.status}`);
      if (input.fromDate < employee.joinDate) throw new ValidationError('Leave cannot start before the join date');
      const type = await manager.getRepository(HrLeaveType).findOneBy({ id: input.leaveTypeId });
      if (!type) throw new NotFoundError('Leave type not found');
      if (!type.isActive) throw new ValidationError('Leave type is inactive');
      const overlap = await manager.getRepository(HrLeaveRequest).createQueryBuilder('r').where('r.employee_id = :id', { id: employee.id })
        .andWhere("r.status IN ('pending','approved')").andWhere('r.from_date <= :to AND r.to_date >= :from', { from: input.fromDate, to: input.toDate }).getOne();
      if (overlap) throw new ConflictError(`Overlaps leave request ${overlap.requestNo} (${overlap.status})`);
      const days = input.halfDay ? 0.5 : inclusiveDays(input.fromDate, input.toDate);
      const year = Number(input.fromDate.slice(0, 4));
      const entitlement = await entitlementFor(manager, employee.id, type, year);
      if (entitlement != null) {
        const used = await usedDays(manager, employee.id, type.id, year, ['pending', 'approved']);
        if (used + days > entitlement) throw new ValidationError(`Insufficient ${type.name} balance: ${entitlement - used} day(s) available, ${days} requested`);
      }
      const requestNo = await nextSequenceNumber(manager, 'HR_LEAVE', 'HRL');
      const saved = await manager.save(manager.getRepository(HrLeaveRequest).create({
        requestNo, employeeId: employee.id, leaveTypeId: type.id, fromDate: input.fromDate, toDate: input.toDate, halfDay: input.halfDay, days: days.toFixed(2),
        reason: input.reason || null, status: 'pending', createdByUserId: userId,
      }));
      return serializeLeave(saved);
    });
  },
  async decideLeave(id: number, decision: 'approved' | 'rejected' | 'cancelled', note: string | null | undefined, userId: number) {
    return AppDataSource.transaction(async (manager) => {
      const peek = await manager.getRepository(HrLeaveRequest).findOneBy({ id });
      if (!peek) throw new NotFoundError('Leave request not found');
      await findEmployee(peek.employeeId, manager, true);
      const r = await manager.getRepository(HrLeaveRequest).createQueryBuilder('r').setLock('pessimistic_write').where('r.id = :id', { id }).getOneOrFail();
      const type = await manager.getRepository(HrLeaveType).findOneByOrFail({ id: r.leaveTypeId });
      if (decision === 'cancelled') {
        if (r.status !== 'pending' && r.status !== 'approved') throw new ConflictError(`Leave request is already ${r.status}`);
        if (r.status === 'approved') await assertNoPayrollLock(manager, r, type);
      } else {
        if (r.status !== 'pending') throw new ConflictError(`Leave request is already ${r.status}`);
        if (decision === 'approved') {
          await assertNoPayrollLock(manager, r, type);
          const year = Number(r.fromDate.slice(0, 4));
          const entitlement = await entitlementFor(manager, r.employeeId, type, year);
          if (entitlement != null) {
            const used = await usedDays(manager, r.employeeId, type.id, year, ['approved'], r.id);
            if (used + Number(r.days) > entitlement) throw new ValidationError(`Insufficient ${type.name} balance to approve: ${entitlement - used} day(s) available`);
          }
        }
      }
      r.status = decision; r.decidedByUserId = userId; r.decidedAt = new Date(); r.decisionNote = note || null;
      return serializeLeave(await manager.save(r));
    });
  },

  // ---------- reports ----------
  async attendanceSummary(query: AttendanceReportQuery) {
    const params: unknown[] = [query.from, query.to];
    let filter = '';
    if (query.departmentId) { filter = ' AND e.department_id = ?'; params.push(query.departmentId); }
    const rows: Array<Record<string, string | number | null>> = await AppDataSource.query(
      `SELECT e.id AS employeeId, e.employee_code AS employeeCode, e.full_name AS employeeName, d.name AS departmentName,
        COUNT(a.id) AS recordedDays, COALESCE(SUM(a.status='present'),0) AS presentDays, COALESCE(SUM(a.status='absent'),0) AS absentDays,
        COALESCE(SUM(a.status='on_leave'),0) AS leaveDays, COALESCE(SUM(a.is_late),0) AS lateCount, COALESCE(SUM(a.is_early_out),0) AS earlyOutCount,
        COALESCE(SUM(a.late_minutes),0) AS lateMinutes, COALESCE(SUM(a.early_minutes),0) AS earlyMinutes, COALESCE(SUM(a.worked_minutes),0) AS workedMinutes
       FROM hr_employees e LEFT JOIN departments d ON d.id = e.department_id
       LEFT JOIN hr_attendance a ON a.employee_id = e.id AND a.work_date BETWEEN ? AND ?
       WHERE e.status <> 'resigned'${filter} GROUP BY e.id, e.employee_code, e.full_name, d.name ORDER BY e.employee_code LIMIT 1000`, params);
    return rows.map((r) => ({ ...r, employeeId: Number(r.employeeId), recordedDays: Number(r.recordedDays), presentDays: Number(r.presentDays), absentDays: Number(r.absentDays), leaveDays: Number(r.leaveDays), lateCount: Number(r.lateCount), earlyOutCount: Number(r.earlyOutCount), lateMinutes: Number(r.lateMinutes), earlyMinutes: Number(r.earlyMinutes), workedHours: Math.round(Number(r.workedMinutes) / 6) / 10 }));
  },
  async leaveBalance(query: LeaveBalanceQuery) {
    const qb = employeeRepo().createQueryBuilder('e').where("e.status <> 'resigned'").orderBy('e.employee_code', 'ASC').take(500);
    if (query.employeeId) qb.andWhere('e.id = :id', { id: query.employeeId });
    if (query.departmentId) qb.andWhere('e.department_id = :d', { d: query.departmentId });
    const employees = await qb.getMany();
    const types = await leaveTypeRepo().find({ where: { isActive: true }, order: { code: 'ASC' } });
    if (!employees.length || !types.length) return [];
    const ids = employees.map((e) => e.id);
    const overrides = await AppDataSource.getRepository(HrLeaveEntitlement).findBy({ employeeId: In(ids), year: query.year });
    const usage: Array<{ employeeId: number; leaveTypeId: number; status: string; total: string }> = await AppDataSource.query(
      `SELECT employee_id AS employeeId, leave_type_id AS leaveTypeId, status, SUM(days) AS total FROM hr_leave_requests WHERE from_date BETWEEN ? AND ? AND status IN ('pending','approved') AND employee_id IN (?) GROUP BY employee_id, leave_type_id, status`,
      [`${query.year}-01-01`, `${query.year}-12-31`, ids]);
    const used = new Map(usage.map((u) => [`${u.employeeId}|${u.leaveTypeId}|${u.status}`, Number(u.total)]));
    const ov = new Map(overrides.map((o) => [`${o.employeeId}|${o.leaveTypeId}`, Number(o.days)]));
    return employees.flatMap((e) => types.map((t) => {
      const entitlement = ov.get(`${e.id}|${t.id}`) ?? (t.yearlyEntitlement == null ? null : Number(t.yearlyEntitlement));
      const taken = used.get(`${e.id}|${t.id}|approved`) ?? 0; const pending = used.get(`${e.id}|${t.id}|pending`) ?? 0;
      return { employeeId: e.id, employeeCode: e.employeeCode, employeeName: e.fullName, leaveTypeId: t.id, leaveTypeCode: t.code, leaveTypeName: t.name, isPaid: t.isPaid, year: query.year, entitlement, taken, pending, balance: entitlement == null ? null : Math.round((entitlement - taken - pending) * 100) / 100 };
    }));
  },
};
