import { z } from 'zod';

export const money = z.number().finite().nonnegative().max(999999999999.99).refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-7, 'Use at most two decimal places');
const percent = z.number().finite().min(0).max(100).refine((v) => Math.abs(v * 10000 - Math.round(v * 10000)) < 1e-6, 'Use at most four decimal places');
const days = z.number().finite().min(0).max(366).refine((v) => Math.abs(v * 2 - Math.round(v * 2)) < 1e-9, 'Use whole or half days');
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'Use HH:MM time');
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM month');
const code = (max: number) => z.string().trim().min(1).max(max).regex(/^[A-Za-z0-9_.\-/]+$/, 'Use letters, digits, - _ . / only');
export const idParam = z.object({ id: z.coerce.number().int().positive() });
const optionalId = z.coerce.number().int().positive().optional();

// Settings
export const settingsSchema = z.object({
  workStartTime: time.optional(), workEndTime: time.optional(), lateGraceMinutes: z.number().int().min(0).max(240).optional(),
  earlyGraceMinutes: z.number().int().min(0).max(240).optional(), noPayDivisor: z.number().int().min(1).max(31).optional(),
}).strict().refine((v) => Object.keys(v).length > 0, 'Supply at least one field');

// Employees
const employmentType = z.enum(['permanent', 'contract', 'probation', 'temporary', 'casual']);
const employeeFields = {
  fullName: z.string().trim().min(1).max(160), userId: z.number().int().positive().nullable().optional(), nationalId: optionalText(40), phone: optionalText(30),
  email: z.email().max(160).nullable().optional(), departmentId: z.number().int().positive().nullable().optional(), designation: optionalText(120),
  employmentType: employmentType.default('permanent'), joinDate: z.iso.date(), bankName: optionalText(120), bankBranch: optionalText(120), bankAccountNo: optionalText(40),
  basicSalary: money.default(0), epfNo: optionalText(40), etfNo: optionalText(40), notes: optionalText(500),
};
export const employeeSchema = z.object({ employeeCode: code(40), ...employeeFields }).strict();
export const updateEmployeeSchema = z.object({
  fullName: employeeFields.fullName.optional(), userId: employeeFields.userId, nationalId: employeeFields.nationalId, phone: employeeFields.phone, email: employeeFields.email,
  departmentId: employeeFields.departmentId, designation: employeeFields.designation, employmentType: employmentType.optional(), joinDate: z.iso.date().optional(),
  resignDate: z.iso.date().nullable().optional(), status: z.enum(['active', 'suspended', 'resigned']).optional(), bankName: employeeFields.bankName, bankBranch: employeeFields.bankBranch,
  bankAccountNo: employeeFields.bankAccountNo, basicSalary: money.optional(), epfNo: employeeFields.epfNo, etfNo: employeeFields.etfNo, notes: employeeFields.notes,
}).strict().refine((v) => Object.keys(v).length > 0, 'Supply at least one field');
export const employeeListQuery = z.object({
  search: z.string().trim().max(80).optional(), status: z.enum(['active', 'suspended', 'resigned']).optional(), departmentId: optionalId,
}).strict();
export const employeeComponentSchema = z.object({
  componentId: z.number().int().positive(), amount: money.nullable().optional(), percentage: percent.nullable().optional(), isActive: z.boolean().default(true),
}).strict();

// Attendance
const attendanceStatus = z.enum(['present', 'absent', 'on_leave', 'holiday', 'off']);
const attendanceFields = {
  workDate: z.iso.date(), status: attendanceStatus.default('present'), checkIn: time.nullable().optional(), checkOut: time.nullable().optional(),
  expectedStart: time.optional(), expectedEnd: time.optional(), remarks: optionalText(255),
};
export const attendanceSchema = z.object({ employeeId: z.number().int().positive(), ...attendanceFields }).strict();
export const attendanceImportSchema = z.object({
  overwrite: z.boolean().default(false),
  rows: z.array(z.object({ employeeCode: z.string().trim().min(1).max(40), ...attendanceFields }).strict()).min(1).max(1000),
}).strict();
export const attendanceListQuery = z.object({
  from: z.iso.date().optional(), to: z.iso.date().optional(), employeeId: optionalId, departmentId: optionalId, status: attendanceStatus.optional(),
  flag: z.enum(['late', 'early', 'late_or_early']).optional(),
}).strict();
export const attendanceIdParam = idParam;

// Leave
export const leaveTypeSchema = z.object({
  code: code(30), name: z.string().trim().min(1).max(120), yearlyEntitlement: days.nullable().default(null), isPaid: z.boolean().default(true), isActive: z.boolean().default(true),
}).strict();
export const updateLeaveTypeSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(), yearlyEntitlement: days.nullable().optional(), isPaid: z.boolean().optional(), isActive: z.boolean().optional(),
}).strict().refine((v) => Object.keys(v).length > 0, 'Supply at least one field');
export const entitlementSchema = z.object({
  employeeId: z.number().int().positive(), leaveTypeId: z.number().int().positive(), year: z.number().int().min(2000).max(2100), days,
}).strict();
export const leaveRequestSchema = z.object({
  employeeId: z.number().int().positive(), leaveTypeId: z.number().int().positive(), fromDate: z.iso.date(), toDate: z.iso.date(),
  halfDay: z.boolean().default(false), reason: optionalText(500),
}).strict()
  .refine((v) => v.toDate >= v.fromDate, { path: ['toDate'], message: 'To date cannot precede from date' })
  .refine((v) => v.fromDate.slice(0, 4) === v.toDate.slice(0, 4), { path: ['toDate'], message: 'A leave request cannot span two calendar years; split it' })
  .refine((v) => !v.halfDay || v.fromDate === v.toDate, { path: ['halfDay'], message: 'Half day leave must be a single date' });
export const leaveDecisionSchema = z.object({ note: optionalText(500) }).strict();
export const leaveCancelSchema = z.object({ note: z.string().trim().min(3).max(500) }).strict();
export const leaveListQuery = z.object({
  search: z.string().trim().max(80).optional(), status: z.enum(['pending', 'approved', 'rejected', 'cancelled']).optional(), employeeId: optionalId,
  leaveTypeId: optionalId, from: z.iso.date().optional(), to: z.iso.date().optional(),
}).strict();

// Salary components
const componentKind = z.enum(['earning', 'deduction', 'employer_contribution']);
export const componentSchema = z.object({
  code: code(30), name: z.string().trim().min(1).max(120), kind: componentKind, calcType: z.enum(['fixed', 'percent_of_basic']), amount: money.default(0),
  percentage: percent.default(0), isStatutory: z.boolean().default(false), appliesToAll: z.boolean().default(false), sortOrder: z.number().int().min(0).max(9999).default(100), isActive: z.boolean().default(true),
}).strict().refine((v) => v.calcType === 'fixed' || v.percentage > 0, { path: ['percentage'], message: 'Percentage must be greater than zero' });
export const updateComponentSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(), calcType: z.enum(['fixed', 'percent_of_basic']).optional(), amount: money.optional(), percentage: percent.optional(),
  isStatutory: z.boolean().optional(), appliesToAll: z.boolean().optional(), sortOrder: z.number().int().min(0).max(9999).optional(), isActive: z.boolean().optional(),
}).strict().refine((v) => Object.keys(v).length > 0, 'Supply at least one field');

// Loans
export const loanSchema = z.object({
  employeeId: z.number().int().positive(), loanType: z.enum(['loan', 'advance']).default('loan'), principal: money.refine((v) => v > 0, 'Amount must be greater than zero'),
  installmentCount: z.number().int().min(1).max(120), startMonth: month, reason: optionalText(500),
}).strict();
export const loanCancelSchema = z.object({ reason: z.string().trim().min(3).max(500) }).strict();
export const loanListQuery = z.object({ employeeId: optionalId, status: z.enum(['active', 'settled', 'cancelled']).optional(), search: z.string().trim().max(80).optional() }).strict();

// Payroll
export const payrollGenerateSchema = z.object({ period: month, notes: optionalText(500) }).strict();
export const payrollPaySchema = z.object({ paymentReference: z.string().trim().min(1).max(120) }).strict();
export const payrollListQuery = z.object({ status: z.enum(['draft', 'approved', 'paid']).optional(), year: z.coerce.number().int().min(2000).max(2100).optional() }).strict();
export const payslipListQuery = z.object({ runId: optionalId, employeeId: optionalId, period: month.optional() }).strict();

// Reports
export const attendanceReportQuery = z.object({ from: z.iso.date(), to: z.iso.date(), departmentId: optionalId }).strict()
  .refine((v) => v.to >= v.from, { path: ['to'], message: 'To date cannot precede from date' });
export const leaveBalanceQuery = z.object({ year: z.coerce.number().int().min(2000).max(2100), employeeId: optionalId, departmentId: optionalId }).strict();
export const salarySummaryQuery = z.object({ period: month }).strict();

export type SettingsInput = z.infer<typeof settingsSchema>;
export type EmployeeInput = z.infer<typeof employeeSchema>;
export type EmployeeUpdate = z.infer<typeof updateEmployeeSchema>;
export type EmployeeListQuery = z.infer<typeof employeeListQuery>;
export type EmployeeComponentInput = z.infer<typeof employeeComponentSchema>;
export type AttendanceInput = z.infer<typeof attendanceSchema>;
export type AttendanceImport = z.infer<typeof attendanceImportSchema>;
export type AttendanceListQuery = z.infer<typeof attendanceListQuery>;
export type LeaveTypeInput = z.infer<typeof leaveTypeSchema>;
export type LeaveTypeUpdate = z.infer<typeof updateLeaveTypeSchema>;
export type EntitlementInput = z.infer<typeof entitlementSchema>;
export type LeaveRequestInput = z.infer<typeof leaveRequestSchema>;
export type LeaveListQuery = z.infer<typeof leaveListQuery>;
export type ComponentInput = z.infer<typeof componentSchema>;
export type ComponentUpdate = z.infer<typeof updateComponentSchema>;
export type LoanInput = z.infer<typeof loanSchema>;
export type LoanListQuery = z.infer<typeof loanListQuery>;
export type PayrollGenerateInput = z.infer<typeof payrollGenerateSchema>;
export type PayrollListQuery = z.infer<typeof payrollListQuery>;
export type PayslipListQuery = z.infer<typeof payslipListQuery>;
export type AttendanceReportQuery = z.infer<typeof attendanceReportQuery>;
export type LeaveBalanceQuery = z.infer<typeof leaveBalanceQuery>;
