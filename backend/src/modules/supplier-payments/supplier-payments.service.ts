import type { EntityManager } from 'typeorm';
import { AppDataSource } from '../../config/data-source.js';
import { Supplier } from '../../database/entities/Supplier.js';
import { SupplierPaymentVoucher } from '../../database/entities/SupplierPaymentVoucher.js';
import { SupplierPaymentVoucherLine } from '../../database/entities/SupplierPaymentVoucherLine.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import { nextSequenceNumber } from '../patients/services/number-sequence.service.js';
import type { CreateVoucherInput, DuesQuery, ListVouchersQuery, RangeQuery, SettleInput } from './supplier-payments.validators.js';

/*
 * Supplier payment vouchers layered on top of pharmacy procurement's supplier invoices.
 *
 * Outstanding for an invoice = invoice amount - SUM(supplier_invoice_payments) - lines on OTHER vouchers in draft/approved.
 * Settled vouchers are not counted as reservations because their lines have already become supplier_invoice_payments rows.
 *
 * Lock order (avoids deadlocks): supplier_invoices rows FOR UPDATE (ascending id) first, then voucher rows.
 * Settlement records payments exactly like procurementService.createPayment (which opens its own transaction and so cannot be
 * composed): lock the invoice row, re-check amount - paid, INSERT INTO supplier_invoice_payments(supplier_invoice_id, amount,
 * paid_on, method, reference, created_by_id). supplier_invoices has no paid/status columns; paid amount is always derived from
 * supplier_invoice_payments, so nothing else needs updating.
 */

const cents = (value: number | string | null | undefined) => Math.round(Number(value ?? 0) * 100);
const amount = (c: number) => (c / 100).toFixed(2);
const RESERVING = `('draft','approved')`;
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const placeholders = (n: number) => Array.from({ length: n }, () => '?').join(',');

type InvoiceState = { id: number; supplierId: number; invoiceNumber: string; amount: number; paid: number; reserved: number };

/** Locks the invoice rows (FOR UPDATE, ascending id) and reads paid/reserved totals with locking reads (latest committed). */
async function lockInvoices(manager: EntityManager, ids: number[], excludeVoucherId: number | null) {
  const sorted = [...new Set(ids)].sort((a, b) => a - b);
  const state = new Map<number, InvoiceState>();
  if (!sorted.length) return state;
  const ph = placeholders(sorted.length);
  const rows: Array<{ id: number; supplierId: number; invoiceNumber: string; amount: string }> = await manager.query(`SELECT id, supplier_id AS supplierId, invoice_number AS invoiceNumber, amount FROM supplier_invoices WHERE id IN (${ph}) ORDER BY id FOR UPDATE`, sorted);
  for (const r of rows) state.set(Number(r.id), { id: Number(r.id), supplierId: Number(r.supplierId), invoiceNumber: r.invoiceNumber, amount: cents(r.amount), paid: 0, reserved: 0 });
  const payments: Array<{ id: number; amount: string }> = await manager.query(`SELECT supplier_invoice_id AS id, amount FROM supplier_invoice_payments WHERE supplier_invoice_id IN (${ph}) LOCK IN SHARE MODE`, sorted);
  for (const p of payments) { const s = state.get(Number(p.id)); if (s) s.paid += cents(p.amount); }
  const reservations: Array<{ id: number; amount: string }> = await manager.query(`SELECT l.supplier_invoice_id AS id, l.amount FROM supplier_payment_voucher_lines l JOIN supplier_payment_vouchers v ON v.id = l.voucher_id WHERE l.supplier_invoice_id IN (${ph}) AND v.status IN ${RESERVING} AND v.id <> ? LOCK IN SHARE MODE`, [...sorted, excludeVoucherId ?? 0]);
  for (const r of reservations) { const s = state.get(Number(r.id)); if (s) s.reserved += cents(r.amount); }
  return state;
}

function checkAllocation(state: Map<number, InvoiceState>, supplierId: number, lines: CreateVoucherInput['lines']) {
  const problems: Array<{ supplierInvoiceId: number; message: string; available?: number }> = [];
  for (const line of lines) {
    const inv = state.get(line.supplierInvoiceId);
    if (!inv) { problems.push({ supplierInvoiceId: line.supplierInvoiceId, message: 'Supplier invoice not found' }); continue; }
    if (inv.supplierId !== supplierId) { problems.push({ supplierInvoiceId: inv.id, message: `Invoice ${inv.invoiceNumber} belongs to another supplier` }); continue; }
    const available = inv.amount - inv.paid - inv.reserved;
    if (cents(line.amount) > available) problems.push({ supplierInvoiceId: inv.id, message: `Amount for invoice ${inv.invoiceNumber} exceeds its outstanding balance`, available: Math.max(0, available) / 100 });
  }
  if (problems.length) throw new ValidationError(problems[0].message, problems);
}

const VOUCHER_SELECT = `SELECT v.id, v.voucher_number AS voucherNumber, v.supplier_id AS supplierId, s.name AS supplierName, s.code AS supplierCode, s.address AS supplierAddress,
  DATE_FORMAT(v.voucher_date,'%Y-%m-%d') AS voucherDate, v.status, v.payment_method AS paymentMethod, v.cheque_number AS chequeNumber, DATE_FORMAT(v.cheque_date,'%Y-%m-%d') AS chequeDate,
  v.bank_name AS bankName, v.bank_reference AS bankReference, v.payee_name AS payeeName, v.ac_payee_only AS acPayeeOnly, v.total_amount AS totalAmount, v.notes,
  v.prepared_by_user_id AS preparedByUserId, pu.full_name AS preparedByName, v.created_at AS preparedAt,
  v.approved_by_user_id AS approvedByUserId, au.full_name AS approvedByName, v.approved_at AS approvedAt, v.approval_comments AS approvalComments,
  v.rejected_by_user_id AS rejectedByUserId, ru.full_name AS rejectedByName, v.rejected_at AS rejectedAt, v.rejection_reason AS rejectionReason,
  v.settled_by_user_id AS settledByUserId, su.full_name AS settledByName, v.settled_at AS settledAt, DATE_FORMAT(v.paid_on,'%Y-%m-%d') AS paidOn, v.settlement_comments AS settlementComments,
  v.cancelled_by_user_id AS cancelledByUserId, cu.full_name AS cancelledByName, v.cancelled_at AS cancelledAt, v.cancellation_reason AS cancellationReason,
  (SELECT COUNT(*) FROM supplier_payment_voucher_lines l WHERE l.voucher_id = v.id) AS lineCount
  FROM supplier_payment_vouchers v JOIN suppliers s ON s.id = v.supplier_id
  LEFT JOIN users pu ON pu.id = v.prepared_by_user_id LEFT JOIN users au ON au.id = v.approved_by_user_id LEFT JOIN users ru ON ru.id = v.rejected_by_user_id
  LEFT JOIN users su ON su.id = v.settled_by_user_id LEFT JOIN users cu ON cu.id = v.cancelled_by_user_id`;
type VoucherRow = Record<string, unknown> & { totalAmount: string; acPayeeOnly: number | boolean; lineCount: number | string };
const serializeVoucher = (row: VoucherRow) => ({ ...row, totalAmount: Number(row.totalAmount), acPayeeOnly: Boolean(Number(row.acPayeeOnly)), lineCount: Number(row.lineCount) });

async function loadVoucher(id: number, manager: EntityManager = AppDataSource.manager) {
  const rows: VoucherRow[] = await manager.query(`${VOUCHER_SELECT} WHERE v.id = ?`, [id]);
  if (!rows.length) throw new NotFoundError('Payment voucher not found');
  const lines: Array<Record<string, unknown> & { amount: string; invoiceAmount: string; paidAmount: string; reservedElsewhere: string }> = await manager.query(
    `SELECT l.id, l.supplier_invoice_id AS supplierInvoiceId, l.amount, l.supplier_invoice_payment_id AS supplierInvoicePaymentId, i.invoice_number AS invoiceNumber,
      DATE_FORMAT(i.invoice_date,'%Y-%m-%d') AS invoiceDate, DATE_FORMAT(i.due_date,'%Y-%m-%d') AS dueDate, po.order_number AS orderNumber, i.amount AS invoiceAmount,
      COALESCE((SELECT SUM(p.amount) FROM supplier_invoice_payments p WHERE p.supplier_invoice_id = i.id), 0) AS paidAmount,
      COALESCE((SELECT SUM(ol.amount) FROM supplier_payment_voucher_lines ol JOIN supplier_payment_vouchers ov ON ov.id = ol.voucher_id WHERE ol.supplier_invoice_id = i.id AND ov.status IN ${RESERVING} AND ov.id <> l.voucher_id), 0) AS reservedElsewhere
     FROM supplier_payment_voucher_lines l JOIN supplier_invoices i ON i.id = l.supplier_invoice_id LEFT JOIN purchase_orders po ON po.id = i.purchase_order_id
     WHERE l.voucher_id = ? ORDER BY i.invoice_date, i.id`, [id]);
  return {
    ...serializeVoucher(rows[0]),
    lines: lines.map((l) => ({ ...l, amount: Number(l.amount), invoiceAmount: Number(l.invoiceAmount), paidAmount: Number(l.paidAmount), reservedElsewhere: Number(l.reservedElsewhere), balance: Number(amount(cents(l.invoiceAmount) - cents(l.paidAmount))) })),
  };
}

const voucherRepo = (m: EntityManager) => m.getRepository(SupplierPaymentVoucher);
const lineRepo = (m: EntityManager) => m.getRepository(SupplierPaymentVoucherLine);
async function lockVoucher(m: EntityManager, id: number) {
  const voucher = await voucherRepo(m).findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
  if (!voucher) throw new NotFoundError('Payment voucher not found');
  return voucher;
}
const paymentFields = (input: Pick<SettleInput, 'paymentMethod' | 'chequeNumber' | 'chequeDate' | 'bankName' | 'bankReference' | 'payeeName' | 'acPayeeOnly'>) => ({
  paymentMethod: input.paymentMethod,
  chequeNumber: input.paymentMethod === 'cheque' ? input.chequeNumber || null : null,
  chequeDate: input.paymentMethod === 'cheque' ? input.chequeDate || null : null,
  bankName: input.bankName || null,
  bankReference: input.bankReference || null,
  payeeName: input.payeeName || null,
  acPayeeOnly: input.acPayeeOnly ?? true,
});

export const supplierPaymentsService = {
  async listSuppliers() {
    const rows: Array<{ id: number; code: string; name: string; isActive: number }> = await AppDataSource.query('SELECT id, code, name, is_active AS isActive FROM suppliers ORDER BY name LIMIT 500');
    return rows.map((r) => ({ ...r, isActive: Boolean(Number(r.isActive)) }));
  },

  /** Open supplier invoices with paid / reserved / available amounts and aging buckets (age from invoice date). */
  async dues(query: DuesQuery) {
    const asOf = query.asOf ?? today();
    const params: unknown[] = [asOf, asOf, asOf, asOf, asOf];
    let where = 'i.invoice_date <= ?';
    if (query.supplierId) { where += ' AND i.supplier_id = ?'; params.push(query.supplierId); }
    const rows: Array<{ id: number; supplierId: number; supplierName: string; supplierCode: string; invoiceNumber: string; invoiceDate: string; dueDate: string | null; orderNumber: string | null; amount: string; paid: string; reserved: string; ageDays: number; overdueDays: number | null }> = await AppDataSource.query(
      `SELECT i.id, i.supplier_id AS supplierId, s.name AS supplierName, s.code AS supplierCode, i.invoice_number AS invoiceNumber, DATE_FORMAT(i.invoice_date,'%Y-%m-%d') AS invoiceDate,
        DATE_FORMAT(i.due_date,'%Y-%m-%d') AS dueDate, po.order_number AS orderNumber, i.amount, COALESCE(p.paid, 0) AS paid, COALESCE(r.reserved, 0) AS reserved,
        DATEDIFF(?, i.invoice_date) AS ageDays, CASE WHEN i.due_date IS NULL THEN NULL ELSE DATEDIFF(?, i.due_date) END AS overdueDays
       FROM supplier_invoices i JOIN suppliers s ON s.id = i.supplier_id LEFT JOIN purchase_orders po ON po.id = i.purchase_order_id
       LEFT JOIN (SELECT supplier_invoice_id, SUM(amount) AS paid FROM supplier_invoice_payments WHERE paid_on <= ? GROUP BY supplier_invoice_id) p ON p.supplier_invoice_id = i.id
       LEFT JOIN (SELECT l.supplier_invoice_id, SUM(l.amount) AS reserved FROM supplier_payment_voucher_lines l JOIN supplier_payment_vouchers v ON v.id = l.voucher_id WHERE v.status IN ${RESERVING} AND v.voucher_date <= ? GROUP BY l.supplier_invoice_id) r ON r.supplier_invoice_id = i.id
       WHERE ${where} AND i.amount - COALESCE(p.paid, 0) > 0
       ORDER BY s.name, i.invoice_date, i.id LIMIT 2000`, params);
    const bucketOf = (age: number) => (age <= 30 ? 'd0_30' : age <= 60 ? 'd31_60' : age <= 90 ? 'd61_90' : 'd90_plus') as 'd0_30' | 'd31_60' | 'd61_90' | 'd90_plus';
    const invoices = rows.map((r) => {
      const outstanding = cents(r.amount) - cents(r.paid);
      return { ...r, ageDays: Number(r.ageDays), overdueDays: r.overdueDays == null ? null : Number(r.overdueDays), amount: Number(r.amount), paid: Number(r.paid), reserved: Number(r.reserved), outstanding: outstanding / 100, available: Math.max(0, outstanding - cents(r.reserved)) / 100, bucket: bucketOf(Number(r.ageDays)) };
    });
    const bySupplier = new Map<number, { supplierId: number; supplierName: string; supplierCode: string; invoiceCount: number; d0_30: number; d31_60: number; d61_90: number; d90_plus: number; outstanding: number; reserved: number }>();
    for (const inv of invoices) {
      const s = bySupplier.get(inv.supplierId) ?? { supplierId: inv.supplierId, supplierName: inv.supplierName, supplierCode: inv.supplierCode, invoiceCount: 0, d0_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, outstanding: 0, reserved: 0 };
      s.invoiceCount += 1; s[inv.bucket] = (cents(s[inv.bucket]) + cents(inv.outstanding)) / 100; s.outstanding = (cents(s.outstanding) + cents(inv.outstanding)) / 100; s.reserved = (cents(s.reserved) + cents(inv.reserved)) / 100;
      bySupplier.set(inv.supplierId, s);
    }
    const suppliers = [...bySupplier.values()];
    const totals = suppliers.reduce((t, s) => ({ d0_30: t.d0_30 + cents(s.d0_30), d31_60: t.d31_60 + cents(s.d31_60), d61_90: t.d61_90 + cents(s.d61_90), d90_plus: t.d90_plus + cents(s.d90_plus), outstanding: t.outstanding + cents(s.outstanding) }), { d0_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, outstanding: 0 });
    return { asOf, invoices, suppliers, totals: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, v / 100])) };
  },

  async list(query: ListVouchersQuery) {
    const conditions: string[] = []; const params: unknown[] = [];
    if (query.status) { conditions.push('v.status = ?'); params.push(query.status); }
    if (query.supplierId) { conditions.push('v.supplier_id = ?'); params.push(query.supplierId); }
    if (query.from) { conditions.push('v.voucher_date >= ?'); params.push(query.from); }
    if (query.to) { conditions.push('v.voucher_date <= ?'); params.push(query.to); }
    if (query.search) { conditions.push('(v.voucher_number LIKE ? OR s.name LIKE ? OR v.cheque_number LIKE ?)'); const like = `%${query.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`; params.push(like, like, like); }
    const rows: VoucherRow[] = await AppDataSource.query(`${VOUCHER_SELECT}${conditions.length ? ` WHERE ${conditions.join(' AND ')}` : ''} ORDER BY v.voucher_date DESC, v.id DESC LIMIT 500`, params);
    return rows.map(serializeVoucher);
  },

  get: (id: number) => loadVoucher(id),

  async create(input: CreateVoucherInput, userId: number) {
    return AppDataSource.transaction(async (m) => {
      const state = await lockInvoices(m, input.lines.map((l) => l.supplierInvoiceId), null);
      if (!(await m.getRepository(Supplier).findOneBy({ id: input.supplierId }))) throw new NotFoundError('Supplier not found');
      checkAllocation(state, input.supplierId, input.lines);
      const total = input.lines.reduce((sum, l) => sum + cents(l.amount), 0);
      const voucher = await voucherRepo(m).save(voucherRepo(m).create({
        voucherNumber: await nextSequenceNumber(m, 'SUPPAY', 'SPV', 6), supplierId: input.supplierId, voucherDate: input.voucherDate, status: 'draft',
        ...paymentFields(input), totalAmount: amount(total), notes: input.notes || null, preparedByUserId: userId,
      }));
      await lineRepo(m).save(input.lines.map((l) => lineRepo(m).create({ voucherId: voucher.id, supplierInvoiceId: l.supplierInvoiceId, amount: l.amount.toFixed(2), supplierInvoicePaymentId: null })));
      return loadVoucher(voucher.id, m);
    });
  },

  /** Replaces header and lines of a draft voucher. Approval/settlement data is untouched (drafts have none). */
  async update(id: number, input: CreateVoucherInput) {
    return AppDataSource.transaction(async (m) => {
      const existing = await lineRepo(m).find({ where: { voucherId: id } });
      const lockedIds = new Set([...existing.map((l) => l.supplierInvoiceId), ...input.lines.map((l) => l.supplierInvoiceId)]);
      const state = await lockInvoices(m, [...lockedIds], id);
      const voucher = await lockVoucher(m, id);
      if (voucher.status !== 'draft') throw new ConflictError(`Only draft vouchers can be edited (voucher is ${voucher.status})`);
      if (voucher.supplierId !== input.supplierId) throw new ValidationError('Supplier of a voucher cannot be changed; cancel it and prepare a new one');
      const current = await lineRepo(m).find({ where: { voucherId: id } });
      if (current.some((l) => !lockedIds.has(l.supplierInvoiceId))) throw new ConflictError('Voucher was changed concurrently; reload and try again');
      checkAllocation(state, input.supplierId, input.lines);
      await lineRepo(m).delete({ voucherId: id });
      await lineRepo(m).save(input.lines.map((l) => lineRepo(m).create({ voucherId: id, supplierInvoiceId: l.supplierInvoiceId, amount: l.amount.toFixed(2), supplierInvoicePaymentId: null })));
      Object.assign(voucher, { voucherDate: input.voucherDate, ...paymentFields(input), totalAmount: amount(input.lines.reduce((s, l) => s + cents(l.amount), 0)), notes: input.notes || null });
      await voucherRepo(m).save(voucher);
      return loadVoucher(id, m);
    });
  },

  async approve(id: number, comments: string | null | undefined, userId: number) {
    return AppDataSource.transaction(async (m) => {
      const voucher = await lockVoucher(m, id);
      if (voucher.status !== 'draft') throw new ConflictError(`Only draft vouchers can be approved (voucher is ${voucher.status})`);
      if (voucher.preparedByUserId === userId) throw new ConflictError('Segregation of duties: the approver must be different from the preparer');
      Object.assign(voucher, { status: 'approved', approvedByUserId: userId, approvedAt: new Date(), approvalComments: comments || null });
      await voucherRepo(m).save(voucher);
      return loadVoucher(id, m);
    });
  },

  async reject(id: number, reason: string, userId: number) {
    return AppDataSource.transaction(async (m) => {
      const voucher = await lockVoucher(m, id);
      if (voucher.status !== 'draft' && voucher.status !== 'approved') throw new ConflictError(`Only draft or approved vouchers can be rejected (voucher is ${voucher.status})`);
      if (voucher.preparedByUserId === userId) throw new ConflictError('Segregation of duties: a preparer cannot reject their own voucher; cancel it instead');
      Object.assign(voucher, { status: 'rejected', rejectedByUserId: userId, rejectedAt: new Date(), rejectionReason: reason });
      await voucherRepo(m).save(voucher);
      return loadVoucher(id, m);
    });
  },

  /**
   * Cancelling releases the invoice reservations of a draft/approved voucher. A settled voucher can never be cancelled: its
   * supplier_invoice_payments rows are real money already paid out (cheque issued / transfer made), the existing procurement
   * module has no payment reversal concept, and silently deleting or netting those rows would rewrite paid history behind
   * supplier invoices. A refund/reversal must be handled as a separate accounting document.
   */
  async cancel(id: number, reason: string, userId: number) {
    return AppDataSource.transaction(async (m) => {
      const voucher = await lockVoucher(m, id);
      if (voucher.status === 'settled') throw new ConflictError('Settled vouchers cannot be cancelled: the supplier invoice payments have already been recorded');
      if (voucher.status !== 'draft' && voucher.status !== 'approved') throw new ConflictError(`Voucher is already ${voucher.status}`);
      Object.assign(voucher, { status: 'cancelled', cancelledByUserId: userId, cancelledAt: new Date(), cancellationReason: reason });
      await voucherRepo(m).save(voucher);
      return loadVoucher(id, m);
    });
  },

  /**
   * Settles an approved voucher in ONE transaction: lock invoices (ascending id, FOR UPDATE — the same row lock taken by
   * procurementService.createPayment), lock the voucher, re-check each line against amount - SUM(payments) (a direct payment
   * made through /api/pharmacy/supplier-invoices/:id/payments after approval could have consumed the balance), insert one
   * supplier_invoice_payments row per line, link it to the line, and mark the voucher settled. Any failure rolls back everything.
   */
  async settle(id: number, input: SettleInput, userId: number) {
    return AppDataSource.transaction(async (m) => {
      const preview = await lineRepo(m).find({ where: { voucherId: id } });
      const lockedIds = new Set(preview.map((l) => l.supplierInvoiceId));
      const state = await lockInvoices(m, [...lockedIds], id);
      const voucher = await lockVoucher(m, id);
      if (voucher.status !== 'approved') throw new ConflictError(`Only approved vouchers can be settled (voucher is ${voucher.status})`);
      if (voucher.preparedByUserId === userId) throw new ConflictError('Segregation of duties: the settling user cannot be the preparer');
      if (input.paidOn < voucher.voucherDate) throw new ValidationError('Payment date cannot precede the voucher date');
      const lines = await lineRepo(m).find({ where: { voucherId: id }, order: { supplierInvoiceId: 'ASC' } });
      if (!lines.length || lines.some((l) => !lockedIds.has(l.supplierInvoiceId))) throw new ConflictError('Voucher was changed concurrently; reload and try again');
      for (const line of lines) {
        const inv = state.get(line.supplierInvoiceId)!;
        if (line.supplierInvoicePaymentId) throw new ConflictError('Voucher line already settled');
        if (cents(line.amount) > inv.amount - inv.paid) throw new ConflictError(`Invoice ${inv.invoiceNumber} no longer has enough balance (a payment was recorded outside this voucher); cancel and re-prepare the voucher`, { supplierInvoiceId: inv.id, balance: (inv.amount - inv.paid) / 100 });
      }
      const pay = paymentFields(input);
      const reference = [voucher.voucherNumber, pay.paymentMethod === 'cheque' ? `Chq ${pay.chequeNumber}` : pay.bankReference].filter(Boolean).join(' / ').slice(0, 120);
      for (const line of lines) {
        // Same columns and semantics as procurementService.createPayment.
        const result: { insertId: number } = await m.query('INSERT INTO supplier_invoice_payments (supplier_invoice_id, amount, paid_on, method, reference, created_by_id) VALUES (?, ?, ?, ?, ?, ?)', [line.supplierInvoiceId, amount(cents(line.amount)), input.paidOn, pay.paymentMethod, reference, userId]);
        await lineRepo(m).update({ id: line.id }, { supplierInvoicePaymentId: result.insertId });
      }
      Object.assign(voucher, { ...pay, status: 'settled', settledByUserId: userId, settledAt: new Date(), paidOn: input.paidOn, settlementComments: input.comments || null });
      await voucherRepo(m).save(voucher);
      return loadVoucher(id, m);
    });
  },

  async statusSummary(from?: string, to?: string) {
    const conditions: string[] = []; const params: unknown[] = [];
    if (from) { conditions.push('voucher_date >= ?'); params.push(from); }
    if (to) { conditions.push('voucher_date <= ?'); params.push(to); }
    const rows: Array<{ status: string; count: number; total: string }> = await AppDataSource.query(`SELECT status, COUNT(*) AS count, COALESCE(SUM(total_amount), 0) AS total FROM supplier_payment_vouchers${conditions.length ? ` WHERE ${conditions.join(' AND ')}` : ''} GROUP BY status`, params);
    return ['draft', 'approved', 'settled', 'rejected', 'cancelled'].map((status) => { const r = rows.find((x) => x.status === status); return { status, count: Number(r?.count ?? 0), total: Number(r?.total ?? 0) }; });
  },

  /** Every supplier invoice payment in the range — voucher settlements and direct procurement payments alike. */
  async paymentsDone(query: RangeQuery) {
    const params: unknown[] = [query.from, query.to];
    let where = 'p.paid_on BETWEEN ? AND ?';
    if (query.supplierId) { where += ' AND i.supplier_id = ?'; params.push(query.supplierId); }
    const rows: Array<Record<string, unknown> & { amount: string; method: string }> = await AppDataSource.query(
      `SELECT p.id, DATE_FORMAT(p.paid_on,'%Y-%m-%d') AS paidOn, p.amount, p.method, p.reference, i.id AS supplierInvoiceId, i.invoice_number AS invoiceNumber,
        i.supplier_id AS supplierId, s.name AS supplierName, v.id AS voucherId, v.voucher_number AS voucherNumber, v.cheque_number AS chequeNumber, u.full_name AS recordedByName
       FROM supplier_invoice_payments p JOIN supplier_invoices i ON i.id = p.supplier_invoice_id JOIN suppliers s ON s.id = i.supplier_id
       LEFT JOIN supplier_payment_voucher_lines l ON l.supplier_invoice_payment_id = p.id LEFT JOIN supplier_payment_vouchers v ON v.id = l.voucher_id
       LEFT JOIN users u ON u.id = p.created_by_id
       WHERE ${where} ORDER BY p.paid_on DESC, p.id DESC LIMIT 1000`, params);
    const payments = rows.map((r) => ({ ...r, amount: Number(r.amount), source: r.voucherId ? 'voucher' : 'direct' }));
    const byMethod: Record<string, number> = {};
    let total = 0;
    for (const p of rows) { byMethod[p.method] = (cents(byMethod[p.method] ?? 0) + cents(p.amount)) / 100; total += cents(p.amount); }
    return { from: query.from, to: query.to, payments, byMethod, total: total / 100 };
  },
};
