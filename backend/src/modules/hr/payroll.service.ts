import { In, type EntityManager } from 'typeorm';
import { AppDataSource } from '../../config/data-source.js';
import { Department } from '../../database/entities/Department.js';
import { HrEmployee } from '../../database/entities/HrEmployee.js';
import { HrEmployeeComponent } from '../../database/entities/HrEmployeeComponent.js';
import { HrLeaveRequest } from '../../database/entities/HrLeaveRequest.js';
import { HrLeaveType } from '../../database/entities/HrLeaveType.js';
import { HrLoan } from '../../database/entities/HrLoan.js';
import { HrLoanInstallment } from '../../database/entities/HrLoanInstallment.js';
import { HrPayrollRun } from '../../database/entities/HrPayrollRun.js';
import { HrPayslip } from '../../database/entities/HrPayslip.js';
import { HrPayslipLine } from '../../database/entities/HrPayslipLine.js';
import { HrSalaryComponent } from '../../database/entities/HrSalaryComponent.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import { nextSequenceNumber } from '../patients/services/number-sequence.service.js';
import { findEmployee, isDuplicate, loadSettings, num, overlapDays, periodBounds, r2 } from './hr.common.js';
import type { ComponentInput, ComponentUpdate, EmployeeComponentInput, LoanInput, LoanListQuery, PayrollGenerateInput, PayrollListQuery, PayslipListQuery } from './hr.validators.js';

const componentRepo = () => AppDataSource.getRepository(HrSalaryComponent);
const loanRepo = () => AppDataSource.getRepository(HrLoan);
const runRepo = () => AppDataSource.getRepository(HrPayrollRun);
const payslipRepo = () => AppDataSource.getRepository(HrPayslip);

const serializeComponent = (c: HrSalaryComponent) => ({ ...c, amount: Number(c.amount), percentage: Number(c.percentage) });
const serializeAssignment = (a: HrEmployeeComponent) => ({ ...a, amount: num(a.amount), percentage: num(a.percentage) });
const serializeLoan = (l: HrLoan) => ({ ...l, principal: Number(l.principal), balance: Number(l.balance) });
const serializeInstallment = (i: HrLoanInstallment) => ({ ...i, amount: Number(i.amount) });
const serializeRun = (r: HrPayrollRun) => ({ ...r, totalGross: Number(r.totalGross), totalDeductions: Number(r.totalDeductions), totalNet: Number(r.totalNet), totalEmployer: Number(r.totalEmployer) });
const serializePayslip = (p: HrPayslip) => ({ ...p, basicSalary: Number(p.basicSalary), noPayDays: Number(p.noPayDays), grossEarnings: Number(p.grossEarnings), totalDeductions: Number(p.totalDeductions), netPay: Number(p.netPay), employerContributions: Number(p.employerContributions) });
const serializeLine = (l: HrPayslipLine) => ({ ...l, amount: Number(l.amount) });

const addMonths = (month: string, n: number) => { const [y, m] = month.split('-').map(Number); const t = y * 12 + (m - 1) + n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };

async function lockRun(manager: EntityManager, id: number) {
  const run = await manager.getRepository(HrPayrollRun).createQueryBuilder('r').setLock('pessimistic_write').where('r.id = :id', { id }).getOne();
  if (!run) throw new NotFoundError('Payroll run not found');
  return run;
}

type DraftLine = Pick<HrPayslipLine, 'kind' | 'source' | 'code' | 'name' | 'componentId' | 'loanInstallmentId' | 'isStatutory' | 'sortOrder'> & { amount: number };

export const payrollService = {
  // ---------- salary components ----------
  async listComponents() { return (await componentRepo().find({ order: { sortOrder: 'ASC', code: 'ASC' } })).map(serializeComponent); },
  async createComponent(input: ComponentInput) {
    if (await componentRepo().findOneBy({ code: input.code })) throw new ConflictError('Component code already exists');
    try { return serializeComponent(await componentRepo().save(componentRepo().create({ ...input, amount: input.amount.toFixed(2), percentage: input.percentage.toFixed(4) }))); }
    catch (error) { if (isDuplicate(error)) throw new ConflictError('Component code already exists'); throw error; }
  },
  async updateComponent(id: number, input: ComponentUpdate) {
    const c = await componentRepo().findOneBy({ id });
    if (!c) throw new NotFoundError('Salary component not found');
    const { amount, percentage, ...rest } = input;
    Object.assign(c, rest);
    if (amount !== undefined) c.amount = amount.toFixed(2);
    if (percentage !== undefined) c.percentage = percentage.toFixed(4);
    if (c.calcType === 'percent_of_basic' && Number(c.percentage) <= 0) throw new ValidationError('Percentage must be greater than zero');
    return serializeComponent(await componentRepo().save(c));
  },
  async listEmployeeComponents(employeeId: number) {
    await findEmployee(employeeId);
    const rows = await AppDataSource.getRepository(HrEmployeeComponent).find({ where: { employeeId }, order: { id: 'ASC' } });
    const components = new Map((await componentRepo().find()).map((c) => [c.id, c]));
    return rows.map((a) => ({ ...serializeAssignment(a), component: components.has(a.componentId) ? serializeComponent(components.get(a.componentId)!) : null }));
  },
  async setEmployeeComponent(employeeId: number, input: EmployeeComponentInput) {
    await findEmployee(employeeId);
    const component = await componentRepo().findOneBy({ id: input.componentId });
    if (!component) throw new NotFoundError('Salary component not found');
    if (component.calcType === 'fixed' && input.percentage != null) throw new ValidationError('Fixed components take an amount override, not a percentage');
    if (component.calcType === 'percent_of_basic' && input.amount != null) throw new ValidationError('Percentage components take a percentage override, not an amount');
    const repo = AppDataSource.getRepository(HrEmployeeComponent);
    const row = (await repo.findOneBy({ employeeId, componentId: component.id })) ?? repo.create({ employeeId, componentId: component.id });
    row.amount = input.amount == null ? null : input.amount.toFixed(2);
    row.percentage = input.percentage == null ? null : input.percentage.toFixed(4);
    row.isActive = input.isActive;
    return serializeAssignment(await repo.save(row));
  },

  // ---------- loans & advances ----------
  async listLoans(query: LoanListQuery) {
    const qb = loanRepo().createQueryBuilder('l').innerJoin(HrEmployee, 'e', 'e.id = l.employee_id').addSelect('e.employee_code', 'employeeCode').addSelect('e.full_name', 'employeeName')
      .orderBy('l.id', 'DESC').limit(500);
    if (query.employeeId) qb.andWhere('l.employee_id = :employeeId', { employeeId: query.employeeId });
    if (query.status) qb.andWhere('l.status = :status', { status: query.status });
    if (query.search) qb.andWhere('(l.loan_no LIKE :s OR e.employee_code LIKE :s OR e.full_name LIKE :s)', { s: `%${query.search}%` });
    const { entities, raw } = await qb.getRawAndEntities<{ l_id: number; employeeCode: string; employeeName: string }>();
    const extra = new Map(raw.map((x) => [Number(x.l_id), x]));
    return entities.map((l) => ({ ...serializeLoan(l), employeeCode: extra.get(l.id)?.employeeCode ?? null, employeeName: extra.get(l.id)?.employeeName ?? null }));
  },
  async getLoan(id: number) {
    const loan = await loanRepo().findOneBy({ id });
    if (!loan) throw new NotFoundError('Loan not found');
    const employee = await findEmployee(loan.employeeId);
    const installments = await AppDataSource.getRepository(HrLoanInstallment).find({ where: { loanId: id }, order: { installmentNo: 'ASC' } });
    return { ...serializeLoan(loan), employeeCode: employee.employeeCode, employeeName: employee.fullName, installments: installments.map(serializeInstallment) };
  },
  async createLoan(input: LoanInput, userId: number) {
    const id = await AppDataSource.transaction(async (manager) => {
      const employee = await findEmployee(input.employeeId, manager, true);
      if (employee.status !== 'active') throw new ConflictError(`Employee ${employee.employeeCode} is ${employee.status}`);
      const cents = Math.round(input.principal * 100);
      const base = Math.floor(cents / input.installmentCount);
      if (base < 1) throw new ValidationError('Installment amount would be below 0.01');
      const loanNo = await nextSequenceNumber(manager, 'HR_LOAN', 'HRLN');
      const loan = await manager.save(manager.getRepository(HrLoan).create({
        loanNo, employeeId: employee.id, loanType: input.loanType, principal: input.principal.toFixed(2), installmentCount: input.installmentCount, startMonth: input.startMonth,
        balance: input.principal.toFixed(2), status: 'active', reason: input.reason || null, createdByUserId: userId,
      }));
      const repo = manager.getRepository(HrLoanInstallment);
      const rows = Array.from({ length: input.installmentCount }, (_, i) => repo.create({
        loanId: loan.id, installmentNo: i + 1, dueMonth: addMonths(input.startMonth, i), status: 'pending', payslipId: null, deductedAt: null,
        amount: ((i === input.installmentCount - 1 ? cents - base * (input.installmentCount - 1) : base) / 100).toFixed(2),
      }));
      await repo.save(rows);
      return loan.id;
    });
    return this.getLoan(id);
  },
  async cancelLoan(id: number, reason: string, userId: number) {
    await AppDataSource.transaction(async (manager) => {
      const loan = await manager.getRepository(HrLoan).createQueryBuilder('l').setLock('pessimistic_write').where('l.id = :id', { id }).getOne();
      if (!loan) throw new NotFoundError('Loan not found');
      if (loan.status !== 'active') throw new ConflictError(`Loan is already ${loan.status}`);
      await manager.getRepository(HrLoanInstallment).update({ loanId: id, status: 'pending' }, { status: 'cancelled' });
      loan.status = 'cancelled'; loan.cancelReason = reason; loan.cancelledByUserId = userId; loan.cancelledAt = new Date();
      await manager.save(loan);
    });
    return this.getLoan(id);
  },

  // ---------- payroll runs ----------
  async listRuns(query: PayrollListQuery) {
    const qb = runRepo().createQueryBuilder('r').orderBy('r.period', 'DESC').take(500);
    if (query.status) qb.andWhere('r.status = :status', { status: query.status });
    if (query.year) qb.andWhere('r.period LIKE :y', { y: `${query.year}-%` });
    return (await qb.getMany()).map(serializeRun);
  },
  async getRun(id: number) {
    const run = await runRepo().findOneBy({ id });
    if (!run) throw new NotFoundError('Payroll run not found');
    const payslips = await payslipRepo().find({ where: { runId: id }, order: { employeeCode: 'ASC' } });
    return { ...serializeRun(run), payslips: payslips.map(serializePayslip) };
  },
  async generate(input: PayrollGenerateInput, userId: number) {
    const runId = await AppDataSource.transaction(async (manager) => {
      const { start, end } = periodBounds(input.period);
      let run = await manager.getRepository(HrPayrollRun).createQueryBuilder('r').setLock('pessimistic_write').where('r.period = :p', { p: input.period }).getOne();
      if (run && run.status !== 'draft') throw new ConflictError(`Payroll for ${input.period} is already ${run.status} and cannot be regenerated`);
      if (run) await manager.getRepository(HrPayslip).delete({ runId: run.id });
      else {
        const runNo = await nextSequenceNumber(manager, 'HR_PAYROLL', 'HRPR');
        run = manager.getRepository(HrPayrollRun).create({ runNo, period: input.period, periodStart: start, periodEnd: end, status: 'draft' });
      }
      const settings = await loadSettings(manager);
      const employees = await manager.getRepository(HrEmployee).createQueryBuilder('e')
        .where('e.join_date <= :end', { end })
        .andWhere("(e.status = 'active' OR (e.status = 'resigned' AND e.resign_date >= :start))", { start })
        .orderBy('e.employee_code', 'ASC').getMany();
      if (!employees.length) throw new ValidationError(`No eligible employees for ${input.period}`);
      const ids = employees.map((e) => e.id);
      const components = await manager.getRepository(HrSalaryComponent).find({ where: { isActive: true }, order: { sortOrder: 'ASC', code: 'ASC' } });
      const assignments = await manager.getRepository(HrEmployeeComponent).findBy({ employeeId: In(ids) });
      const assigned = new Map(assignments.map((a) => [`${a.employeeId}|${a.componentId}`, a]));
      const unpaidLeave = await manager.getRepository(HrLeaveRequest).createQueryBuilder('r').innerJoin(HrLeaveType, 't', 't.id = r.leave_type_id')
        .where('t.is_paid = 0').andWhere("r.status = 'approved'").andWhere('r.employee_id IN (:...ids)', { ids })
        .andWhere('r.from_date <= :end AND r.to_date >= :start', { start, end }).getMany();
      const installments = await manager.getRepository(HrLoanInstallment).createQueryBuilder('i').innerJoin(HrLoan, 'l', 'l.id = i.loan_id')
        .addSelect('l.employee_id', 'employeeId').addSelect('l.loan_no', 'loanNo').addSelect('l.loan_type', 'loanType')
        .where("i.status = 'pending'").andWhere("l.status = 'active'").andWhere('i.due_month <= :p', { p: input.period }).andWhere('l.employee_id IN (:...ids)', { ids })
        .orderBy('i.due_month', 'ASC').addOrderBy('i.id', 'ASC').getRawAndEntities<{ i_id: number; employeeId: number; loanNo: string; loanType: string }>();
      const loanInfo = new Map(installments.raw.map((x) => [Number(x.i_id), x]));
      const depIds = [...new Set(employees.map((e) => e.departmentId).filter((v): v is number => v != null))];
      const departments = new Map(depIds.length ? (await manager.getRepository(Department).findBy({ id: In(depIds) })).map((d) => [d.id, d.name]) : []);

      run.notes = input.notes || null; run.generatedByUserId = userId; run.generatedAt = new Date();
      run.employeeCount = 0; run.totalGross = '0.00'; run.totalDeductions = '0.00'; run.totalNet = '0.00'; run.totalEmployer = '0.00';
      try { run = await manager.save(run); } catch (error) { if (isDuplicate(error)) throw new ConflictError(`Payroll for ${input.period} is being generated by another user`); throw error; }

      const totals = { gross: 0, deductions: 0, net: 0, employer: 0 };
      for (const e of employees) {
        const basic = Number(e.basicSalary);
        const lines: DraftLine[] = [{ kind: 'earning', source: 'basic', code: 'BASIC', name: 'Basic salary', amount: basic, componentId: null, loanInstallmentId: null, isStatutory: false, sortOrder: 0 }];
        for (const c of components) {
          const a = assigned.get(`${e.id}|${c.id}`);
          if (a ? !a.isActive : !c.appliesToAll) continue;
          const amount = c.calcType === 'fixed' ? Number(a?.amount ?? c.amount) : r2((basic * Number(a?.percentage ?? c.percentage)) / 100);
          if (amount <= 0) continue;
          lines.push({ kind: c.kind, source: 'component', code: c.code, name: c.name, amount, componentId: c.id, loanInstallmentId: null, isStatutory: c.isStatutory, sortOrder: c.sortOrder });
        }
        const noPayDays = unpaidLeave.filter((r) => r.employeeId === e.id).reduce((sum, r) => sum + (r.halfDay ? 0.5 : overlapDays(r.fromDate, r.toDate, start, end)), 0);
        if (noPayDays > 0 && basic > 0) lines.push({ kind: 'deduction', source: 'no_pay', code: 'NOPAY', name: `No-pay leave (${noPayDays} day${noPayDays === 1 ? '' : 's'})`, amount: r2(Math.min(basic, (basic / settings.noPayDivisor) * noPayDays)), componentId: null, loanInstallmentId: null, isStatutory: false, sortOrder: 9000 });
        for (const i of installments.entities) {
          const info = loanInfo.get(i.id);
          if (!info || Number(info.employeeId) !== e.id) continue;
          lines.push({ kind: 'deduction', source: 'loan', code: info.loanNo, name: `${info.loanType === 'advance' ? 'Salary advance' : 'Staff loan'} ${info.loanNo} #${i.installmentNo} (${i.dueMonth})`, amount: Number(i.amount), componentId: null, loanInstallmentId: i.id, isStatutory: false, sortOrder: 9100 });
        }
        const sum = (kind: DraftLine['kind']) => r2(lines.filter((l) => l.kind === kind).reduce((s, l) => s + l.amount, 0));
        const gross = sum('earning'); const deductions = sum('deduction'); const employer = sum('employer_contribution'); const net = r2(gross - deductions);
        if (net < 0) throw new ValidationError(`Net pay for ${e.employeeCode} would be negative (${net.toFixed(2)}); review loans or deductions`);
        const slip = await manager.save(manager.getRepository(HrPayslip).create({
          runId: run.id, employeeId: e.id, employeeCode: e.employeeCode, employeeName: e.fullName, departmentId: e.departmentId, departmentName: e.departmentId ? departments.get(e.departmentId) ?? null : null,
          designation: e.designation, bankName: e.bankName, bankAccountNo: e.bankAccountNo, epfNo: e.epfNo, basicSalary: basic.toFixed(2), noPayDays: noPayDays.toFixed(2),
          grossEarnings: gross.toFixed(2), totalDeductions: deductions.toFixed(2), netPay: net.toFixed(2), employerContributions: employer.toFixed(2),
        }));
        await manager.getRepository(HrPayslipLine).save(lines.map((l) => manager.getRepository(HrPayslipLine).create({ ...l, payslipId: slip.id, amount: l.amount.toFixed(2) })));
        totals.gross += gross; totals.deductions += deductions; totals.net += net; totals.employer += employer;
      }
      run.employeeCount = employees.length; run.totalGross = r2(totals.gross).toFixed(2); run.totalDeductions = r2(totals.deductions).toFixed(2);
      run.totalNet = r2(totals.net).toFixed(2); run.totalEmployer = r2(totals.employer).toFixed(2);
      await manager.save(run);
      return run.id;
    });
    return this.getRun(runId);
  },
  async approve(id: number, userId: number) {
    await AppDataSource.transaction(async (manager) => {
      const run = await lockRun(manager, id);
      if (run.status !== 'draft') throw new ConflictError(`Payroll run is already ${run.status}`);
      const lines: Array<{ installmentId: number; payslipId: number }> = await manager.query(
        'SELECT l.loan_installment_id AS installmentId, l.payslip_id AS payslipId FROM hr_payslip_lines l JOIN hr_payslips p ON p.id = l.payslip_id WHERE p.run_id = ? AND l.loan_installment_id IS NOT NULL', [id]);
      if (lines.length) {
        const installmentIds = lines.map((l) => Number(l.installmentId));
        const installments = await manager.getRepository(HrLoanInstallment).createQueryBuilder('i').setLock('pessimistic_write').where('i.id IN (:...ids)', { ids: installmentIds }).getMany();
        const loanIds = [...new Set(installments.map((i) => i.loanId))];
        const loans = new Map((await manager.getRepository(HrLoan).createQueryBuilder('l').setLock('pessimistic_write').where('l.id IN (:...ids)', { ids: loanIds }).orderBy('l.id').getMany()).map((l) => [l.id, l]));
        const stale = installments.filter((i) => i.status !== 'pending' || loans.get(i.loanId)?.status !== 'active');
        if (stale.length || installments.length !== installmentIds.length) throw new ConflictError('Loan installments changed since this draft was generated; regenerate the payroll before approving');
        const slipFor = new Map(lines.map((l) => [Number(l.installmentId), Number(l.payslipId)]));
        const now = new Date();
        for (const i of installments) {
          const loan = loans.get(i.loanId)!;
          const balance = r2(Number(loan.balance) - Number(i.amount));
          if (balance < 0) throw new ConflictError(`Loan ${loan.loanNo} would be over-recovered`);
          loan.balance = balance.toFixed(2);
          if (balance === 0) loan.status = 'settled';
          i.status = 'deducted'; i.payslipId = slipFor.get(i.id)!; i.deductedAt = now;
        }
        await manager.save([...installments]);
        await manager.save([...loans.values()]);
      }
      run.status = 'approved'; run.approvedByUserId = userId; run.approvedAt = new Date();
      await manager.save(run);
    });
    return this.getRun(id);
  },
  async markPaid(id: number, paymentReference: string, userId: number) {
    await AppDataSource.transaction(async (manager) => {
      const run = await lockRun(manager, id);
      if (run.status !== 'approved') throw new ConflictError(run.status === 'paid' ? 'Payroll run is already paid' : 'Approve the payroll run before marking it paid');
      run.status = 'paid'; run.paidByUserId = userId; run.paidAt = new Date(); run.paymentReference = paymentReference;
      await manager.save(run);
    });
    return this.getRun(id);
  },
  async discardDraft(id: number) {
    await AppDataSource.transaction(async (manager) => {
      const run = await lockRun(manager, id);
      if (run.status !== 'draft') throw new ConflictError(`Only draft payroll runs can be discarded (this one is ${run.status})`);
      await manager.getRepository(HrPayslip).delete({ runId: id });
      await manager.getRepository(HrPayrollRun).delete({ id });
    });
    return { id, discarded: true };
  },

  // ---------- payslips ----------
  async listPayslips(query: PayslipListQuery) {
    const qb = payslipRepo().createQueryBuilder('p').innerJoin(HrPayrollRun, 'r', 'r.id = p.run_id').addSelect('r.period', 'period').addSelect('r.status', 'runStatus')
      .orderBy('r.period', 'DESC').addOrderBy('p.employee_code', 'ASC').limit(500);
    if (query.runId) qb.andWhere('p.run_id = :runId', { runId: query.runId });
    if (query.employeeId) qb.andWhere('p.employee_id = :employeeId', { employeeId: query.employeeId });
    if (query.period) qb.andWhere('r.period = :period', { period: query.period });
    const { entities, raw } = await qb.getRawAndEntities<{ p_id: number; period: string; runStatus: string }>();
    const extra = new Map(raw.map((x) => [Number(x.p_id), x]));
    return entities.map((p) => ({ ...serializePayslip(p), period: extra.get(p.id)?.period ?? null, runStatus: extra.get(p.id)?.runStatus ?? null }));
  },
  async getPayslip(id: number) {
    const slip = await payslipRepo().findOneBy({ id });
    if (!slip) throw new NotFoundError('Payslip not found');
    const run = await runRepo().findOneByOrFail({ id: slip.runId });
    const lines = await AppDataSource.getRepository(HrPayslipLine).find({ where: { payslipId: id }, order: { sortOrder: 'ASC', id: 'ASC' } });
    return { ...serializePayslip(slip), run: serializeRun(run), lines: lines.map(serializeLine) };
  },

  // ---------- reports ----------
  async salarySummary(period: string) {
    const run = await runRepo().findOneBy({ period });
    if (!run) return { period, run: null, departments: [] };
    const rows: Array<Record<string, string | number | null>> = await AppDataSource.query(
      `SELECT x.departmentName, COUNT(*) AS employeeCount, SUM(x.basic_salary) AS basicSalary, SUM(x.gross_earnings) AS grossEarnings,
        SUM(x.total_deductions) AS totalDeductions, SUM(x.net_pay) AS netPay, SUM(x.employer_contributions) AS employerContributions, SUM(x.statutory) AS statutory
       FROM (SELECT COALESCE(p.department_name,'Unassigned') AS departmentName, p.basic_salary, p.gross_earnings, p.total_deductions, p.net_pay, p.employer_contributions,
               COALESCE((SELECT SUM(l.amount) FROM hr_payslip_lines l WHERE l.payslip_id = p.id AND l.is_statutory = 1), 0) AS statutory
             FROM hr_payslips p WHERE p.run_id = ?) x
       GROUP BY x.departmentName ORDER BY x.departmentName`, [run.id]);
    return {
      period, run: serializeRun(run),
      departments: rows.map((r) => ({ departmentName: r.departmentName, employeeCount: Number(r.employeeCount), basicSalary: Number(r.basicSalary), grossEarnings: Number(r.grossEarnings), totalDeductions: Number(r.totalDeductions), netPay: Number(r.netPay), employerContributions: Number(r.employerContributions), statutory: Number(r.statutory) })),
    };
  },
};
