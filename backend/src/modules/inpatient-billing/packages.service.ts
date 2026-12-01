/**
 * Treatment packages on inpatient bills: one fixed-price line replaces the charges it covers.
 * Covered charges stay on the bill (status 'in_package') so the patient and insurer see what was done, but they are
 * not added to the total. Day-based heads (bed, nursing, housekeeping) are covered only for the package's included
 * days; extra days are charged normally.
 */
import type { EntityManager } from 'typeorm';
import { AppDataSource } from '../../config/data-source.js';
import { InpatientCharge } from '../../database/entities/InpatientCharge.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import { BILL_HEAD_KEYS, BILL_HEAD_LABEL, headOfLine, type BillHead } from './bill-heads.js';
import { admissionRow, assertOpen, cancelCharge, cents, fromCents, lockAccount } from './inpatient-billing.shared.js';

/** Charged per day of stay: a package covers these only for its included days. */
export const DAY_BASED_HEADS: BillHead[] = ['bed', 'nursing', 'housekeeping'];

export interface PackageCover { coveredHeads: string[]; includedDays: number }
export interface CoverableLine { status: string; billHead: string | null; category: string; description: string | null; chargeDate: string }

/** 0 for the admission day, 1 for the next day, ... */
export function stayDay(chargeDate: string, admittedOn: string): number {
  return Math.round((Date.parse(`${chargeDate}T00:00:00Z`) - Date.parse(`${admittedOn}T00:00:00Z`)) / 86_400_000);
}

/** Is this line covered by the package? Only active, non-package lines in a covered head (and within the days). */
export function isCovered(cover: PackageCover, line: CoverableLine, admittedOn: string): boolean {
  if (line.status !== 'active' || line.billHead === 'package') return false;
  const head = headOfLine(line);
  if (!cover.coveredHeads.includes(head)) return false;
  if (DAY_BASED_HEADS.includes(head)) return stayDay(line.chargeDate, admittedOn) < cover.includedDays;
  return true;
}

export interface PackageInput { code: string; name: string; price: number; gstRate?: number | null; includedDays: number; coveredHeads: string[]; inclusions?: string | null; exclusions?: string | null; isActive?: boolean }

const heads = (value: string) => value.split(',').map((h) => h.trim()).filter(Boolean);
const packageRow = (r: Record<string, any>) => ({
  id: Number(r.id), code: r.code, name: r.name, price: Number(r.price), gstRate: r.gst_rate === null ? null : Number(r.gst_rate), includedDays: Number(r.included_days),
  coveredHeads: heads(r.covered_heads), coveredLabels: heads(r.covered_heads).map((h) => BILL_HEAD_LABEL[h] ?? h), inclusions: r.inclusions, exclusions: r.exclusions, isActive: Boolean(Number(r.is_active)),
});

function checkHeads(list: string[]) {
  const bad = list.filter((h) => !BILL_HEAD_KEYS.includes(h as BillHead) || h === 'package');
  if (bad.length) throw new ValidationError(`Unknown bill head: ${bad.join(', ')}`);
  if (!list.length) throw new ValidationError('Choose at least one bill head the package covers');
}

/** Marks every charge the active package covers; called after charges change on an open bill. */
export async function applyPackageCoverage(manager: EntityManager, accountId: number, admittedOn: string) {
  const [pkg] = await manager.query("SELECT id, covered_heads, included_days FROM inpatient_bill_packages WHERE account_id = ? AND status = 'active' LIMIT 1", [accountId]);
  if (!pkg) return 0;
  const cover = { coveredHeads: heads(pkg.covered_heads), includedDays: Number(pkg.included_days) };
  const lines: Array<{ id: number; status: string; bill_head: string | null; category: string; description: string | null; charge_date: string }> = await manager.query(
    "SELECT id, status, bill_head, category, description, DATE_FORMAT(charge_date, '%Y-%m-%d') AS charge_date FROM inpatient_charges WHERE account_id = ? AND status = 'active'", [accountId]);
  const ids = lines.filter((l) => isCovered(cover, { status: l.status, billHead: l.bill_head, category: l.category, description: l.description, chargeDate: l.charge_date }, admittedOn)).map((l) => Number(l.id));
  if (ids.length) await manager.query("UPDATE inpatient_charges SET status = 'in_package', bill_package_id = ? WHERE id IN (?) AND status = 'active'", [pkg.id, ids]);
  return ids.length;
}

export const packagesService = {
  async list(includeInactive = false) {
    return (await AppDataSource.query(`SELECT * FROM billing_packages${includeInactive ? '' : ' WHERE is_active = 1'} ORDER BY name`)).map(packageRow);
  },
  async create(input: PackageInput) {
    checkHeads(input.coveredHeads);
    const [dup] = await AppDataSource.query('SELECT id FROM billing_packages WHERE code = ?', [input.code.trim()]);
    if (dup) throw new ConflictError(`Code ${input.code.trim()} is already used`);
    const r = await AppDataSource.query('INSERT INTO billing_packages (code, name, price, gst_rate, included_days, covered_heads, inclusions, exclusions, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [input.code.trim(), input.name.trim(), input.price, input.gstRate ?? null, input.includedDays, [...new Set(input.coveredHeads)].join(','), input.inclusions?.trim() || null, input.exclusions?.trim() || null, input.isActive === false ? 0 : 1]);
    return packageRow((await AppDataSource.query('SELECT * FROM billing_packages WHERE id = ?', [r.insertId]))[0]);
  },
  async update(id: number, input: Partial<PackageInput>) {
    const [current] = await AppDataSource.query('SELECT id FROM billing_packages WHERE id = ?', [id]);
    if (!current) throw new NotFoundError('Package not found');
    if (input.coveredHeads) checkHeads(input.coveredHeads);
    const sets: string[] = []; const params: unknown[] = [];
    const put = (col: string, v: unknown) => { sets.push(`${col} = ?`); params.push(v); };
    if (input.name !== undefined) put('name', input.name.trim());
    if (input.price !== undefined) put('price', input.price);
    if (input.gstRate !== undefined) put('gst_rate', input.gstRate);
    if (input.includedDays !== undefined) put('included_days', input.includedDays);
    if (input.coveredHeads !== undefined) put('covered_heads', [...new Set(input.coveredHeads)].join(','));
    if (input.inclusions !== undefined) put('inclusions', input.inclusions?.trim() || null);
    if (input.exclusions !== undefined) put('exclusions', input.exclusions?.trim() || null);
    if (input.isActive !== undefined) put('is_active', input.isActive ? 1 : 0);
    if (sets.length) await AppDataSource.query(`UPDATE billing_packages SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
    return packageRow((await AppDataSource.query('SELECT * FROM billing_packages WHERE id = ?', [id]))[0]);
  },

  /** The package on this bill (if any), for the bill screen and print. */
  async onBill(manager: EntityManager, accountId: number | null) {
    if (!accountId) return null;
    const [row] = await manager.query("SELECT bp.*, (SELECT COUNT(*) FROM inpatient_charges c WHERE c.bill_package_id = bp.id AND c.status = 'in_package') AS covered_lines, (SELECT COALESCE(SUM(c.amount),0) FROM inpatient_charges c WHERE c.bill_package_id = bp.id AND c.status = 'in_package') AS covered_amount FROM inpatient_bill_packages bp WHERE bp.account_id = ? AND bp.status = 'active' LIMIT 1", [accountId]);
    if (!row) return null;
    return { id: Number(row.id), packageId: Number(row.package_id), name: row.name, price: Number(row.price), includedDays: Number(row.included_days), coveredHeads: heads(row.covered_heads), coveredLines: Number(row.covered_lines), coveredAmount: Number(row.covered_amount), appliedAt: row.applied_at };
  },

  async apply(admissionId: number, packageId: number, userId: number) {
    await AppDataSource.transaction(async (manager) => {
      const account = await lockAccount(manager, admissionId);
      assertOpen(account);
      const [pkg] = await manager.query('SELECT * FROM billing_packages WHERE id = ? AND is_active = 1', [packageId]);
      if (!pkg) throw new NotFoundError('Active package not found');
      const [existing] = await manager.query("SELECT name FROM inpatient_bill_packages WHERE account_id = ? AND status = 'active'", [account.id]);
      if (existing) throw new ConflictError(`This bill already has the package "${existing.name}". Remove it first.`);
      const adm = await admissionRow(manager, admissionId);
      const repo = manager.getRepository(InpatientCharge);
      const price = cents(pkg.price);
      const line = await repo.save(repo.create({
        accountId: account.id, admissionId, category: 'service', billHead: 'package', chargeDate: adm.admittedOn, description: `Package: ${pkg.name}`,
        chargeMasterId: null, doctorId: null, wardId: null, bedId: null, allocationId: null, quantity: '1.00', unitPrice: fromCents(price), amount: fromCents(price),
        gstRate: pkg.gst_rate !== null && Number(pkg.gst_rate) > 0 ? pkg.gst_rate : null, status: 'active', accrualKey: null, createdByUserId: userId,
      }));
      await manager.query('INSERT INTO inpatient_bill_packages (account_id, package_id, name, price, included_days, covered_heads, charge_id, applied_by_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [account.id, pkg.id, pkg.name, pkg.price, pkg.included_days, pkg.covered_heads, line.id, userId]);
      await applyPackageCoverage(manager, account.id, adm.admittedOn);
    });
  },

  /** Takes the package off: covered charges are charged again and the package line is cancelled. */
  async remove(admissionId: number, reason: string, userId: number) {
    await AppDataSource.transaction(async (manager) => {
      const account = await lockAccount(manager, admissionId);
      assertOpen(account);
      const [bp] = await manager.query("SELECT id, charge_id FROM inpatient_bill_packages WHERE account_id = ? AND status = 'active' FOR UPDATE", [account.id]);
      if (!bp) throw new NotFoundError('This bill has no package');
      await manager.query("UPDATE inpatient_charges SET status = 'active', bill_package_id = NULL WHERE bill_package_id = ? AND status = 'in_package'", [bp.id]);
      if (bp.charge_id) {
        const repo = manager.getRepository(InpatientCharge);
        const line = await repo.findOne({ where: { id: Number(bp.charge_id) } });
        if (line && line.status === 'active') await repo.save(cancelCharge(line, `Package removed: ${reason}`, userId));
      }
      await manager.query("UPDATE inpatient_bill_packages SET status = 'removed', removed_reason = ?, removed_at = CURRENT_TIMESTAMP WHERE id = ?", [reason.slice(0, 500), bp.id]);
    });
  },
};
