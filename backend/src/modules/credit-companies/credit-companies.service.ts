import type { EntityManager } from 'typeorm';
import { AppDataSource } from '../../config/data-source.js';
import { CreditAdjustment } from '../../database/entities/CreditAdjustment.js';
import { CreditBill } from '../../database/entities/CreditBill.js';
import { CreditCompany } from '../../database/entities/CreditCompany.js';
import { CreditCompanyCoverage } from '../../database/entities/CreditCompanyCoverage.js';
import { CreditSettlement } from '../../database/entities/CreditSettlement.js';
import { CreditSettlementAllocation } from '../../database/entities/CreditSettlementAllocation.js';
import { Invoice } from '../../database/entities/Invoice.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import { nextSequenceNumber } from '../patients/services/number-sequence.service.js';
import type {
  AdjustmentDecision, AdjustmentInput, AdjustmentListQuery, BillListQuery, CompanyInput, CompanyListQuery, CompanyUpdate, CoverageInput,
  CoverageListQuery, CoverageUpdate, CreditBillInput, InvoiceLookupQuery, SettlementInput, SettlementListQuery,
} from './credit-companies.validators.js';

export const cents = (value: number | string | null | undefined) => Math.round(Number(value ?? 0) * 100);
export const fromCents = (value: number) => Math.round(value) / 100;
const toFixed = (value: number) => value.toFixed(2);
const PATIENT_NAME = "CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name)";
const like = (s: string) => `%${s.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

export async function dbToday(manager: EntityManager = AppDataSource.manager): Promise<string> {
  const [row] = await manager.query("SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS today");
  return row.today as string;
}
function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const serializeCompany = (c: CreditCompany) => ({ ...c, creditLimit: c.creditLimit == null ? null : Number(c.creditLimit), isActive: Boolean(c.isActive) });
const serializeCoverage = (c: CreditCompanyCoverage) => ({ ...c, coveragePercent: Number(c.coveragePercent), isActive: Boolean(c.isActive) });

function outstandingCents(b: Pick<CreditBill, 'amount' | 'settledAmount' | 'adjustedAmount'>) { return cents(b.amount) - cents(b.settledAmount) - cents(b.adjustedAmount); }
function recomputeStatus(b: CreditBill) {
  if (b.status === 'cancelled') return;
  const out = outstandingCents(b);
  b.status = out <= 0 ? 'settled' : cents(b.settledAmount) + cents(b.adjustedAmount) > 0 ? 'partially_settled' : 'outstanding';
}

async function lockCompany(manager: EntityManager, id: number) {
  const company = await manager.getRepository(CreditCompany).createQueryBuilder('c').setLock('pessimistic_write').where('c.id = :id', { id }).getOne();
  if (!company) throw new NotFoundError('Credit company not found');
  return company;
}
async function companyOutstandingCents(manager: EntityManager, companyId: number) {
  const [row] = await manager.query("SELECT COALESCE(SUM(amount - settled_amount - adjusted_amount),0) AS outstanding FROM credit_bills WHERE company_id = ? AND status IN ('outstanding','partially_settled')", [companyId]);
  return cents(row.outstanding);
}
async function invoiceAssignedCents(manager: EntityManager, invoiceId: number) {
  const [row] = await manager.query("SELECT COALESCE(SUM(amount),0) AS assigned FROM credit_bills WHERE invoice_id = ? AND status <> 'cancelled'", [invoiceId]);
  return cents(row.assigned);
}

type Raw = Record<string, unknown>;
const num = (v: unknown) => (v == null ? 0 : Number(v));
function billRow(r: Raw) {
  const amount = num(r.amount); const settled = num(r.settled_amount); const adjusted = num(r.adjusted_amount);
  return {
    id: num(r.id), billNumber: r.bill_number as string, companyId: num(r.company_id), companyCode: r.company_code as string, companyName: r.company_name as string,
    invoiceId: num(r.invoice_id), invoiceNumber: r.invoice_number as string, patientId: num(r.patient_id), patientName: r.patient_name as string, patientMrdNumber: r.mrd_number as string,
    coverageId: r.coverage_id == null ? null : num(r.coverage_id), memberNumber: (r.member_number as string | null) ?? null, billType: r.bill_type as string,
    billDate: r.bill_date as string, dueDate: r.due_date as string, amount, settledAmount: settled, adjustedAmount: adjusted,
    outstandingAmount: fromCents(cents(amount) - cents(settled) - cents(adjusted)), status: r.status as string, notes: (r.notes as string | null) ?? null,
    cancelReason: (r.cancel_reason as string | null) ?? null, cancelledAt: r.cancelled_at ?? null, createdAt: r.created_at,
  };
}
const BILL_SELECT = `SELECT b.id, b.bill_number, b.company_id, c.code AS company_code, c.name AS company_name, b.invoice_id, i.invoice_number, b.patient_id, ${PATIENT_NAME} AS patient_name, p.mrd_number,
  b.coverage_id, cv.member_number, b.bill_type, DATE_FORMAT(b.bill_date,'%Y-%m-%d') AS bill_date, DATE_FORMAT(b.due_date,'%Y-%m-%d') AS due_date, b.amount, b.settled_amount, b.adjusted_amount,
  b.status, b.notes, b.cancel_reason, b.cancelled_at, b.created_at
  FROM credit_bills b JOIN credit_companies c ON c.id = b.company_id JOIN invoices i ON i.id = b.invoice_id JOIN patients p ON p.id = b.patient_id LEFT JOIN credit_company_coverages cv ON cv.id = b.coverage_id`;

async function getBillRow(id: number, manager: EntityManager = AppDataSource.manager) {
  const [row] = await manager.query(`${BILL_SELECT} WHERE b.id = ?`, [id]);
  if (!row) throw new NotFoundError('Credit bill not found');
  return billRow(row);
}

function settlementRow(r: Raw) {
  return {
    id: num(r.id), receiptNumber: r.receipt_number as string, companyId: num(r.company_id), companyCode: r.company_code as string, companyName: r.company_name as string,
    receivedOn: r.received_on as string, method: r.method as string, referenceNumber: (r.reference_number as string | null) ?? null, bankName: (r.bank_name as string | null) ?? null,
    chequeDate: (r.cheque_date as string | null) ?? null, realizedAt: r.realized_at ?? null, amount: num(r.amount), status: r.status as string, notes: (r.notes as string | null) ?? null,
    cancelReason: (r.cancel_reason as string | null) ?? null, cancelledAt: r.cancelled_at ?? null, cancelledByName: (r.cancelled_by_name as string | null) ?? null,
    createdByName: (r.created_by_name as string | null) ?? null, createdAt: r.created_at,
  };
}
const SETTLEMENT_SELECT = `SELECT s.id, s.receipt_number, s.company_id, c.code AS company_code, c.name AS company_name, DATE_FORMAT(s.received_on,'%Y-%m-%d') AS received_on, s.method, s.reference_number,
  s.bank_name, DATE_FORMAT(s.cheque_date,'%Y-%m-%d') AS cheque_date, s.realized_at, s.amount, s.status, s.notes, s.cancel_reason, s.cancelled_at, cu.full_name AS cancelled_by_name, u.full_name AS created_by_name, s.created_at
  FROM credit_settlements s JOIN credit_companies c ON c.id = s.company_id LEFT JOIN users u ON u.id = s.created_by_user_id LEFT JOIN users cu ON cu.id = s.cancelled_by_user_id`;

export async function listSettlementRows(query: { companyId?: number; status?: string; method?: string; search?: string; from?: string; to?: string }) {
  const where: string[] = []; const params: unknown[] = [];
  if (query.companyId) { where.push('s.company_id = ?'); params.push(query.companyId); }
  if (query.status) { where.push('s.status = ?'); params.push(query.status); }
  if (query.method) { where.push('s.method = ?'); params.push(query.method); }
  if (query.from) { where.push('s.received_on >= ?'); params.push(query.from); }
  if (query.to) { where.push('s.received_on <= ?'); params.push(query.to); }
  if (query.search) { where.push('(s.receipt_number LIKE ? OR s.reference_number LIKE ? OR c.name LIKE ?)'); const s = like(query.search); params.push(s, s, s); }
  const rows: Raw[] = await AppDataSource.query(`${SETTLEMENT_SELECT}${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY s.received_on DESC, s.id DESC LIMIT 500`, params);
  return rows.map(settlementRow);
}

async function getSettlement(id: number, manager: EntityManager = AppDataSource.manager) {
  const [row] = await manager.query(`${SETTLEMENT_SELECT} WHERE s.id = ?`, [id]);
  if (!row) throw new NotFoundError('Settlement not found');
  const allocations: Raw[] = await manager.query(`SELECT a.id, a.credit_bill_id, a.amount, b.bill_number, DATE_FORMAT(b.bill_date,'%Y-%m-%d') AS bill_date, b.amount AS bill_amount, i.invoice_number, ${PATIENT_NAME} AS patient_name, p.mrd_number
    FROM credit_settlement_allocations a JOIN credit_bills b ON b.id = a.credit_bill_id JOIN invoices i ON i.id = b.invoice_id JOIN patients p ON p.id = b.patient_id WHERE a.settlement_id = ? ORDER BY a.id`, [id]);
  const [company] = await manager.query('SELECT code, name, contact_person, phone, email, address FROM credit_companies WHERE id = ?', [row.company_id]);
  return {
    ...settlementRow(row),
    company: { code: company.code, name: company.name, contactPerson: company.contact_person, phone: company.phone, email: company.email, address: company.address },
    allocations: allocations.map((a) => ({ id: num(a.id), creditBillId: num(a.credit_bill_id), amount: num(a.amount), billNumber: a.bill_number as string, billDate: a.bill_date as string, billAmount: num(a.bill_amount), invoiceNumber: a.invoice_number as string, patientName: a.patient_name as string, patientMrdNumber: a.mrd_number as string })),
  };
}

function adjustmentRow(r: Raw) {
  return {
    id: num(r.id), adjustmentNumber: r.adjustment_number as string, companyId: num(r.company_id), companyName: r.company_name as string, creditBillId: num(r.credit_bill_id),
    billNumber: r.bill_number as string, adjustmentType: r.adjustment_type as string, amount: num(r.amount), reason: r.reason as string, status: r.status as string,
    requestedByName: (r.requested_by_name as string | null) ?? null, decidedByName: (r.decided_by_name as string | null) ?? null, decidedAt: r.decided_at ?? null,
    decisionNote: (r.decision_note as string | null) ?? null, createdAt: r.created_at,
  };
}
const ADJ_SELECT = `SELECT x.id, x.adjustment_number, x.company_id, c.name AS company_name, x.credit_bill_id, b.bill_number, x.adjustment_type, x.amount, x.reason, x.status,
  ru.full_name AS requested_by_name, du.full_name AS decided_by_name, x.decided_at, x.decision_note, x.created_at
  FROM credit_adjustments x JOIN credit_companies c ON c.id = x.company_id JOIN credit_bills b ON b.id = x.credit_bill_id LEFT JOIN users ru ON ru.id = x.requested_by_user_id LEFT JOIN users du ON du.id = x.decided_by_user_id`;
async function getAdjustment(id: number) {
  const [row] = await AppDataSource.query(`${ADJ_SELECT} WHERE x.id = ?`, [id]);
  if (!row) throw new NotFoundError('Adjustment not found');
  return adjustmentRow(row);
}

export const creditCompaniesService = {
  // ---------- Companies ----------
  async listCompanies(query: CompanyListQuery) {
    const where: string[] = []; const params: unknown[] = [];
    if (query.status === 'active') where.push('c.is_active = 1');
    if (query.status === 'inactive') where.push('c.is_active = 0');
    if (query.search) { where.push('(c.code LIKE ? OR c.name LIKE ?)'); params.push(like(query.search), like(query.search)); }
    const rows: Raw[] = await AppDataSource.query(`SELECT c.id, COALESCE(SUM(CASE WHEN b.status IN ('outstanding','partially_settled') THEN b.amount - b.settled_amount - b.adjusted_amount ELSE 0 END),0) AS outstanding
      FROM credit_companies c LEFT JOIN credit_bills b ON b.company_id = c.id${where.length ? ` WHERE ${where.join(' AND ')}` : ''} GROUP BY c.id ORDER BY c.name LIMIT 500`, params);
    if (!rows.length) return [];
    const companies = await AppDataSource.getRepository(CreditCompany).createQueryBuilder('c').where('c.id IN (:...ids)', { ids: rows.map((r) => num(r.id)) }).orderBy('c.name', 'ASC').getMany();
    const outstanding = new Map(rows.map((r) => [num(r.id), cents(r.outstanding as string)]));
    return companies.map((c) => {
      const out = outstanding.get(c.id) ?? 0;
      return { ...serializeCompany(c), outstandingAmount: fromCents(out), availableCredit: c.creditLimit == null ? null : fromCents(cents(c.creditLimit) - out) };
    });
  },
  async getCompany(id: number) {
    const company = await AppDataSource.getRepository(CreditCompany).findOneBy({ id });
    if (!company) throw new NotFoundError('Credit company not found');
    const out = await companyOutstandingCents(AppDataSource.manager, id);
    return { ...serializeCompany(company), outstandingAmount: fromCents(out), availableCredit: company.creditLimit == null ? null : fromCents(cents(company.creditLimit) - out) };
  },
  async createCompany(input: CompanyInput, userId: number) {
    const repo = AppDataSource.getRepository(CreditCompany);
    if (await repo.findOneBy({ code: input.code })) throw new ConflictError('Credit company code already exists');
    const entity = repo.create({
      code: input.code, name: input.name, companyType: input.companyType, contactPerson: input.contactPerson || null, phone: input.phone || null, email: input.email || null,
      address: input.address || null, creditLimit: input.creditLimit == null ? null : toFixed(input.creditLimit), creditDays: input.creditDays, notes: input.notes || null, isActive: true, createdByUserId: userId,
    });
    try { return this.getCompany((await repo.save(entity)).id); } catch (error) { if ((error as { code?: string }).code === 'ER_DUP_ENTRY') throw new ConflictError('Credit company code already exists'); throw error; }
  },
  async updateCompany(id: number, input: CompanyUpdate) {
    return AppDataSource.transaction(async (manager) => {
      const company = await lockCompany(manager, id);
      const { creditLimit, ...rest } = input;
      for (const [key, value] of Object.entries(rest)) {
        if (value === undefined) continue;
        (company as unknown as Record<string, unknown>)[key] = typeof value === 'string' && value === '' ? null : value;
      }
      if (creditLimit !== undefined) {
        if (creditLimit != null && cents(creditLimit) < await companyOutstandingCents(manager, id)) throw new ConflictError('Credit limit cannot be below the current outstanding balance');
        company.creditLimit = creditLimit == null ? null : toFixed(creditLimit);
      }
      await manager.getRepository(CreditCompany).save(company);
      return company.id;
    }).then((companyId) => this.getCompany(companyId));
  },

  // ---------- Coverage ----------
  async listCoverages(query: CoverageListQuery) {
    const where: string[] = []; const params: unknown[] = [];
    if (query.patientId) { where.push('cv.patient_id = ?'); params.push(query.patientId); }
    if (query.companyId) { where.push('cv.company_id = ?'); params.push(query.companyId); }
    if (query.activeOn) { where.push('cv.is_active = 1 AND cv.valid_from <= ? AND (cv.valid_to IS NULL OR cv.valid_to >= ?)'); params.push(query.activeOn, query.activeOn); }
    if (query.search) { const s = like(query.search); where.push(`(cv.member_number LIKE ? OR p.mrd_number LIKE ? OR ${PATIENT_NAME} LIKE ? OR c.name LIKE ?)`); params.push(s, s, s, s); }
    const rows: Raw[] = await AppDataSource.query(`SELECT cv.id, cv.company_id, c.code AS company_code, c.name AS company_name, cv.patient_id, ${PATIENT_NAME} AS patient_name, p.mrd_number, cv.member_number, cv.employee_name,
      cv.relationship, DATE_FORMAT(cv.valid_from,'%Y-%m-%d') AS valid_from, DATE_FORMAT(cv.valid_to,'%Y-%m-%d') AS valid_to, cv.coverage_percent, cv.is_active, cv.notes
      FROM credit_company_coverages cv JOIN credit_companies c ON c.id = cv.company_id JOIN patients p ON p.id = cv.patient_id${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY cv.id DESC LIMIT 500`, params);
    return rows.map((r) => ({
      id: num(r.id), companyId: num(r.company_id), companyCode: r.company_code as string, companyName: r.company_name as string, patientId: num(r.patient_id), patientName: r.patient_name as string,
      patientMrdNumber: r.mrd_number as string, memberNumber: r.member_number as string, employeeName: (r.employee_name as string | null) ?? null, relationship: (r.relationship as string | null) ?? null,
      validFrom: r.valid_from as string, validTo: (r.valid_to as string | null) ?? null, coveragePercent: num(r.coverage_percent), isActive: Boolean(num(r.is_active)), notes: (r.notes as string | null) ?? null,
    }));
  },
  async createCoverage(input: CoverageInput, userId: number) {
    const company = await AppDataSource.getRepository(CreditCompany).findOneBy({ id: input.companyId });
    if (!company) throw new ValidationError('Credit company not found');
    if (!company.isActive) throw new ConflictError('Credit company is inactive');
    const [patient] = await AppDataSource.query('SELECT id FROM patients WHERE id = ?', [input.patientId]);
    if (!patient) throw new ValidationError('Patient not found');
    const [overlap] = await AppDataSource.query(`SELECT id FROM credit_company_coverages WHERE company_id = ? AND patient_id = ? AND is_active = 1 AND valid_from <= COALESCE(?, '9999-12-31') AND COALESCE(valid_to, '9999-12-31') >= ? LIMIT 1`,
      [input.companyId, input.patientId, input.validTo ?? null, input.validFrom]);
    if (overlap) throw new ConflictError('Patient already has active coverage with this company for an overlapping period');
    const repo = AppDataSource.getRepository(CreditCompanyCoverage);
    const saved = await repo.save(repo.create({
      companyId: input.companyId, patientId: input.patientId, memberNumber: input.memberNumber, employeeName: input.employeeName || null, relationship: input.relationship || null,
      validFrom: input.validFrom, validTo: input.validTo || null, coveragePercent: toFixed(input.coveragePercent), notes: input.notes || null, isActive: true, createdByUserId: userId,
    }));
    return serializeCoverage(saved);
  },
  async updateCoverage(id: number, input: CoverageUpdate) {
    const repo = AppDataSource.getRepository(CreditCompanyCoverage);
    const coverage = await repo.findOneBy({ id });
    if (!coverage) throw new NotFoundError('Coverage not found');
    const { coveragePercent, ...rest } = input;
    for (const [key, value] of Object.entries(rest)) { if (value !== undefined) (coverage as unknown as Record<string, unknown>)[key] = value === '' ? null : value; }
    if (coveragePercent !== undefined) coverage.coveragePercent = toFixed(coveragePercent);
    if (coverage.validTo && coverage.validTo < coverage.validFrom) throw new ValidationError('Valid-to date cannot precede valid-from date');
    return serializeCoverage(await repo.save(coverage));
  },

  // ---------- Invoice lookup (read-only view of billing invoices) ----------
  async lookupInvoices(query: InvoiceLookupQuery) {
    const where: string[] = ["i.status <> 'cancelled'"]; const params: unknown[] = [];
    if (query.patientId) { where.push('i.patient_id = ?'); params.push(query.patientId); }
    if (query.search) { const s = like(query.search); where.push(`(i.invoice_number LIKE ? OR p.mrd_number LIKE ? OR ${PATIENT_NAME} LIKE ?)`); params.push(s, s, s); }
    const rows: Raw[] = await AppDataSource.query(`SELECT i.id, i.invoice_number, i.patient_id, ${PATIENT_NAME} AS patient_name, p.mrd_number, i.status, i.total, i.paid_amount, i.balance_amount, i.created_at,
      COALESCE((SELECT SUM(b.amount) FROM credit_bills b WHERE b.invoice_id = i.id AND b.status <> 'cancelled'),0) AS assigned
      FROM invoices i JOIN patients p ON p.id = i.patient_id WHERE ${where.join(' AND ')} ORDER BY i.id DESC LIMIT 50`, params);
    return rows.map((r) => ({
      id: num(r.id), invoiceNumber: r.invoice_number as string, patientId: num(r.patient_id), patientName: r.patient_name as string, patientMrdNumber: r.mrd_number as string, status: r.status as string,
      total: num(r.total), paidAmount: num(r.paid_amount), balanceAmount: num(r.balance_amount), assignedAmount: num(r.assigned),
      assignableAmount: fromCents(Math.max(0, cents(r.balance_amount as string) - cents(r.assigned as string))), createdAt: r.created_at,
    }));
  },

  // ---------- Credit bills ----------
  async listBills(query: BillListQuery) {
    const where: string[] = []; const params: unknown[] = [];
    if (query.companyId) { where.push('b.company_id = ?'); params.push(query.companyId); }
    if (query.patientId) { where.push('b.patient_id = ?'); params.push(query.patientId); }
    if (query.invoiceId) { where.push('b.invoice_id = ?'); params.push(query.invoiceId); }
    if (query.status === 'open') where.push("b.status IN ('outstanding','partially_settled')");
    else if (query.status) { where.push('b.status = ?'); params.push(query.status); }
    if (query.from) { where.push('b.bill_date >= ?'); params.push(query.from); }
    if (query.to) { where.push('b.bill_date <= ?'); params.push(query.to); }
    if (query.search) { const s = like(query.search); where.push(`(b.bill_number LIKE ? OR i.invoice_number LIKE ? OR p.mrd_number LIKE ? OR ${PATIENT_NAME} LIKE ?)`); params.push(s, s, s, s); }
    const rows: Raw[] = await AppDataSource.query(`${BILL_SELECT}${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY b.bill_date DESC, b.id DESC LIMIT 500`, params);
    return rows.map(billRow);
  },
  async getBill(id: number) {
    const bill = await getBillRow(id);
    const allocations: Raw[] = await AppDataSource.query(`SELECT a.id, a.amount, s.id AS settlement_id, s.receipt_number, DATE_FORMAT(s.received_on,'%Y-%m-%d') AS received_on, s.method, s.status
      FROM credit_settlement_allocations a JOIN credit_settlements s ON s.id = a.settlement_id WHERE a.credit_bill_id = ? ORDER BY s.received_on, a.id`, [id]);
    const adjustments: Raw[] = await AppDataSource.query(`${ADJ_SELECT} WHERE x.credit_bill_id = ? ORDER BY x.id`, [id]);
    return {
      ...bill,
      allocations: allocations.map((a) => ({ id: num(a.id), amount: num(a.amount), settlementId: num(a.settlement_id), receiptNumber: a.receipt_number as string, receivedOn: a.received_on as string, method: a.method as string, status: a.status as string })),
      adjustments: adjustments.map(adjustmentRow),
    };
  },
  async createBill(input: CreditBillInput, userId: number) {
    const id = await AppDataSource.transaction(async (manager) => {
      const company = await lockCompany(manager, input.companyId);
      if (!company.isActive) throw new ConflictError('Credit company is inactive');
      const invoice = await manager.getRepository(Invoice).createQueryBuilder('invoice').setLock('pessimistic_write').where('invoice.id = :id', { id: input.invoiceId }).getOne();
      if (!invoice) throw new NotFoundError('Invoice not found');
      if (invoice.status === 'cancelled') throw new ConflictError('Cancelled invoices cannot be billed to a credit company');
      const assignable = cents(invoice.balanceAmount) - await invoiceAssignedCents(manager, invoice.id);
      if (assignable <= 0) throw new ConflictError('Invoice has no unassigned balance left for credit billing');
      const amount = input.amount === undefined ? assignable : cents(input.amount);
      if (amount > assignable) throw new ConflictError(`Amount exceeds the unassigned invoice balance of ${toFixed(fromCents(assignable))}`);
      if (company.creditLimit != null) {
        const outstanding = await companyOutstandingCents(manager, company.id);
        if (outstanding + amount > cents(company.creditLimit)) throw new ConflictError(`Credit limit exceeded: outstanding ${toFixed(fromCents(outstanding))} + ${toFixed(fromCents(amount))} > limit ${Number(company.creditLimit).toFixed(2)}`);
      }
      const today = await dbToday(manager);
      const billDate = input.billDate ?? today;
      if (billDate > today) throw new ValidationError('Bill date cannot be in the future');
      let coverageId: number | null = null;
      const coverageRepo = manager.getRepository(CreditCompanyCoverage);
      if (input.coverageId) {
        const coverage = await coverageRepo.findOneBy({ id: input.coverageId });
        if (!coverage || coverage.companyId !== company.id || coverage.patientId !== invoice.patientId) throw new ValidationError('Coverage does not belong to this patient and company');
        if (!coverage.isActive || coverage.validFrom > billDate || (coverage.validTo && coverage.validTo < billDate)) throw new ValidationError('Coverage is not valid on the bill date');
        coverageId = coverage.id;
      } else {
        const [match] = await manager.query('SELECT id FROM credit_company_coverages WHERE company_id = ? AND patient_id = ? AND is_active = 1 AND valid_from <= ? AND (valid_to IS NULL OR valid_to >= ?) ORDER BY id DESC LIMIT 1',
          [company.id, invoice.patientId, billDate, billDate]);
        coverageId = match ? num(match.id) : null;
      }
      const repo = manager.getRepository(CreditBill);
      const bill = await repo.save(repo.create({
        billNumber: await nextSequenceNumber(manager, 'CREDIT_BILL', 'CCB', 6), companyId: company.id, invoiceId: invoice.id, patientId: invoice.patientId, coverageId,
        billType: input.billType, billDate, dueDate: addDays(billDate, company.creditDays), amount: toFixed(fromCents(amount)), settledAmount: '0.00', adjustedAmount: '0.00',
        status: 'outstanding', notes: input.notes || null, createdByUserId: userId,
      }));
      return bill.id;
    });
    return getBillRow(id);
  },
  async cancelBill(id: number, reason: string, userId: number) {
    await AppDataSource.transaction(async (manager) => {
      const lookup = await manager.getRepository(CreditBill).findOneBy({ id });
      if (!lookup) throw new NotFoundError('Credit bill not found');
      await lockCompany(manager, lookup.companyId);
      const bill = (await manager.getRepository(CreditBill).createQueryBuilder('b').setLock('pessimistic_write').where('b.id = :id', { id }).getOne())!;
      if (bill.status === 'cancelled') throw new ConflictError('Credit bill is already cancelled');
      if (cents(bill.settledAmount) > 0 || cents(bill.adjustedAmount) > 0) throw new ConflictError('Credit bill has settlements or adjustments; cancel those first');
      const [pending] = await manager.query("SELECT id FROM credit_adjustments WHERE credit_bill_id = ? AND status = 'pending' LIMIT 1", [id]);
      if (pending) throw new ConflictError('Credit bill has a pending adjustment; decide it first');
      bill.status = 'cancelled'; bill.cancelReason = reason; bill.cancelledByUserId = userId; bill.cancelledAt = new Date();
      await manager.getRepository(CreditBill).save(bill);
    });
    return getBillRow(id);
  },

  // ---------- Settlements ----------
  listSettlements(query: SettlementListQuery) { return listSettlementRows(query); },
  getSettlement(id: number) { return getSettlement(id); },
  async createSettlement(input: SettlementInput, userId: number) {
    const id = await AppDataSource.transaction(async (manager) => {
      const company = await lockCompany(manager, input.companyId);
      const today = await dbToday(manager);
      if (input.receivedOn > today) throw new ValidationError('Received date cannot be in the future');
      const ids = input.allocations.map((a) => a.creditBillId).sort((a, b) => a - b);
      const bills = await manager.getRepository(CreditBill).createQueryBuilder('b').setLock('pessimistic_write').where('b.id IN (:...ids)', { ids }).orderBy('b.id', 'ASC').getMany();
      const byId = new Map(bills.map((b) => [b.id, b]));
      for (const allocation of input.allocations) {
        const bill = byId.get(allocation.creditBillId);
        if (!bill || bill.companyId !== company.id) throw new ValidationError(`Credit bill ${allocation.creditBillId} does not belong to this company`);
        if (bill.status === 'cancelled') throw new ConflictError(`Credit bill ${bill.billNumber} is cancelled`);
        const out = outstandingCents(bill);
        if (cents(allocation.amount) > out) throw new ConflictError(`Allocation for ${bill.billNumber} exceeds its outstanding balance of ${toFixed(fromCents(out))}`);
      }
      const settlementRepo = manager.getRepository(CreditSettlement);
      const settlement = await settlementRepo.save(settlementRepo.create({
        receiptNumber: await nextSequenceNumber(manager, 'CREDIT_RECEIPT', 'CCR', 6), companyId: company.id, receivedOn: input.receivedOn, method: input.method,
        referenceNumber: input.referenceNumber || null, bankName: input.bankName || null, chequeDate: input.method === 'cheque' ? input.chequeDate || input.receivedOn : null,
        realizedAt: input.method === 'cheque' ? null : new Date(), amount: toFixed(input.amount), status: 'active', notes: input.notes || null, createdByUserId: userId,
      }));
      const allocationRepo = manager.getRepository(CreditSettlementAllocation);
      for (const allocation of input.allocations) {
        const bill = byId.get(allocation.creditBillId)!;
        await allocationRepo.save(allocationRepo.create({ settlementId: settlement.id, creditBillId: bill.id, amount: toFixed(allocation.amount) }));
        bill.settledAmount = toFixed(fromCents(cents(bill.settledAmount) + cents(allocation.amount)));
        recomputeStatus(bill);
        await manager.getRepository(CreditBill).save(bill);
      }
      return settlement.id;
    });
    return getSettlement(id);
  },
  async realizeSettlement(id: number) {
    await AppDataSource.transaction(async (manager) => {
      const settlement = await manager.getRepository(CreditSettlement).createQueryBuilder('s').setLock('pessimistic_write').where('s.id = :id', { id }).getOne();
      if (!settlement) throw new NotFoundError('Settlement not found');
      if (settlement.status === 'cancelled') throw new ConflictError('Cancelled settlements cannot be realized');
      if (settlement.realizedAt) throw new ConflictError('Settlement is already realized');
      settlement.realizedAt = new Date();
      await manager.getRepository(CreditSettlement).save(settlement);
    });
    return getSettlement(id);
  },
  async cancelSettlement(id: number, reason: string, userId: number) {
    await AppDataSource.transaction(async (manager) => {
      const lookup = await manager.getRepository(CreditSettlement).findOneBy({ id });
      if (!lookup) throw new NotFoundError('Settlement not found');
      await lockCompany(manager, lookup.companyId);
      const settlement = (await manager.getRepository(CreditSettlement).createQueryBuilder('s').setLock('pessimistic_write').where('s.id = :id', { id }).getOne())!;
      if (settlement.status === 'cancelled') throw new ConflictError('Settlement is already cancelled');
      const allocations = await manager.getRepository(CreditSettlementAllocation).find({ where: { settlementId: id } });
      const ids = allocations.map((a) => a.creditBillId).sort((a, b) => a - b);
      const bills = ids.length ? await manager.getRepository(CreditBill).createQueryBuilder('b').setLock('pessimistic_write').where('b.id IN (:...ids)', { ids }).orderBy('b.id', 'ASC').getMany() : [];
      const byId = new Map(bills.map((b) => [b.id, b]));
      for (const allocation of allocations) {
        const bill = byId.get(allocation.creditBillId)!;
        const settled = cents(bill.settledAmount) - cents(allocation.amount);
        if (settled < 0) throw new ConflictError(`Settled amount on ${bill.billNumber} would become negative`);
        bill.settledAmount = toFixed(fromCents(settled));
        recomputeStatus(bill);
        await manager.getRepository(CreditBill).save(bill);
      }
      settlement.status = 'cancelled'; settlement.cancelReason = reason; settlement.cancelledByUserId = userId; settlement.cancelledAt = new Date();
      await manager.getRepository(CreditSettlement).save(settlement);
    });
    return getSettlement(id);
  },

  // ---------- Credit notes / write-offs ----------
  async listAdjustments(query: AdjustmentListQuery) {
    const where: string[] = []; const params: unknown[] = [];
    if (query.companyId) { where.push('x.company_id = ?'); params.push(query.companyId); }
    if (query.creditBillId) { where.push('x.credit_bill_id = ?'); params.push(query.creditBillId); }
    if (query.status) { where.push('x.status = ?'); params.push(query.status); }
    const rows: Raw[] = await AppDataSource.query(`${ADJ_SELECT}${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY x.id DESC LIMIT 500`, params);
    return rows.map(adjustmentRow);
  },
  async requestAdjustment(input: AdjustmentInput, userId: number) {
    const id = await AppDataSource.transaction(async (manager) => {
      const lookup = await manager.getRepository(CreditBill).findOneBy({ id: input.creditBillId });
      if (!lookup) throw new ValidationError('Credit bill not found');
      await lockCompany(manager, lookup.companyId);
      const bill = (await manager.getRepository(CreditBill).createQueryBuilder('b').setLock('pessimistic_write').where('b.id = :id', { id: input.creditBillId }).getOne())!;
      if (bill.status === 'cancelled') throw new ConflictError('Cancelled credit bills cannot be adjusted');
      const [pending] = await manager.query("SELECT COALESCE(SUM(amount),0) AS pending FROM credit_adjustments WHERE credit_bill_id = ? AND status = 'pending'", [bill.id]);
      const available = outstandingCents(bill) - cents(pending.pending);
      if (cents(input.amount) > available) throw new ConflictError(`Adjustment exceeds the outstanding balance available for adjustment (${toFixed(fromCents(Math.max(0, available)))})`);
      const repo = manager.getRepository(CreditAdjustment);
      const saved = await repo.save(repo.create({
        adjustmentNumber: await nextSequenceNumber(manager, 'CREDIT_ADJ', 'CCA', 6), companyId: bill.companyId, creditBillId: bill.id, adjustmentType: input.adjustmentType,
        amount: toFixed(input.amount), reason: input.reason, status: 'pending', requestedByUserId: userId,
      }));
      return saved.id;
    });
    return getAdjustment(id);
  },
  async decideAdjustment(id: number, input: AdjustmentDecision, userId: number) {
    await AppDataSource.transaction(async (manager) => {
      const lookup = await manager.getRepository(CreditAdjustment).findOneBy({ id });
      if (!lookup) throw new NotFoundError('Adjustment not found');
      await lockCompany(manager, lookup.companyId);
      const adjustment = (await manager.getRepository(CreditAdjustment).createQueryBuilder('x').setLock('pessimistic_write').where('x.id = :id', { id }).getOne())!;
      if (adjustment.status !== 'pending') throw new ConflictError('Only pending adjustments can be decided');
      if (input.decision === 'approve') {
        const bill = (await manager.getRepository(CreditBill).createQueryBuilder('b').setLock('pessimistic_write').where('b.id = :id', { id: adjustment.creditBillId }).getOne())!;
        if (bill.status === 'cancelled') throw new ConflictError('Credit bill is cancelled');
        if (cents(adjustment.amount) > outstandingCents(bill)) throw new ConflictError('Adjustment exceeds the current outstanding balance of the bill');
        bill.adjustedAmount = toFixed(fromCents(cents(bill.adjustedAmount) + cents(adjustment.amount)));
        recomputeStatus(bill);
        await manager.getRepository(CreditBill).save(bill);
        adjustment.status = 'approved';
      } else adjustment.status = 'rejected';
      adjustment.decidedByUserId = userId; adjustment.decidedAt = new Date(); adjustment.decisionNote = input.note || null;
      await manager.getRepository(CreditAdjustment).save(adjustment);
    });
    return getAdjustment(id);
  },
};

