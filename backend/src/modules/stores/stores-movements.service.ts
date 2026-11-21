import { In, type EntityManager } from 'typeorm';
import { AppDataSource } from '../../config/data-source.js';
import { StoreAdjustment } from '../../database/entities/StoreAdjustment.js';
import { StoreBatch } from '../../database/entities/StoreBatch.js';
import { StoreGrn } from '../../database/entities/StoreGrn.js';
import { StoreGrnLine } from '../../database/entities/StoreGrnLine.js';
import { StoreIssue } from '../../database/entities/StoreIssue.js';
import { StoreIssueLine } from '../../database/entities/StoreIssueLine.js';
import { StoreItem } from '../../database/entities/StoreItem.js';
import { StoreLocation } from '../../database/entities/StoreLocation.js';
import { StoreRequest } from '../../database/entities/StoreRequest.js';
import { StoreRequestLine } from '../../database/entities/StoreRequestLine.js';
import { StoreReturn } from '../../database/entities/StoreReturn.js';
import { StoreReturnLine } from '../../database/entities/StoreReturnLine.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import { nextSequenceNumber } from '../patients/services/number-sequence.service.js';
import { allocateFefo, assertDateOrder, fromPaise, lineTotal, lockBatch, lockRow, moveBatch, num, paise, writeLedger } from './stores.stock.js';
import type {
  AdjustmentInput, AdjustmentQuery, GrnInput, GrnQuery, IssueInput, IssueQuery, IssueRequestInput, IssueReturnInput, PurchaseReturnInput, RequestInput, RequestQuery,
} from './stores.validators.js';

const q = <T = any>(sql: string, params: unknown[] = []) => AppDataSource.query(sql, params) as Promise<T[]>;
const like = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

function dateFilters(alias: string, column: string, query: { from?: string; to?: string; storeId?: number }, storeColumn: string | null, where: string[], params: unknown[]) {
  if (query.from) { where.push(`${alias}.${column} >= ?`); params.push(query.from); }
  if (query.to) { where.push(`${alias}.${column} <= ?`); params.push(query.to); }
  if (query.storeId && storeColumn) { where.push(storeColumn); params.push(query.storeId); }
}
const whereSql = (where: string[]) => (where.length ? `WHERE ${where.join(' AND ')}` : '');

async function activeStore(m: EntityManager, id: number, label = 'Store') {
  const store = await m.getRepository(StoreLocation).findOneBy({ id });
  if (!store) throw new ValidationError(`${label} not found`);
  if (!store.isActive) throw new ValidationError(`${label} ${store.code} is inactive`);
  return store;
}
async function activeItems(m: EntityManager, ids: number[]) {
  const items = await m.getRepository(StoreItem).findBy({ id: In(ids) });
  const map = new Map(items.map((i) => [i.id, i]));
  for (const id of ids) {
    const item = map.get(id);
    if (!item) throw new ValidationError(`Store item ${id} not found`);
    if (!item.isActive) throw new ValidationError(`Store item ${item.code} is inactive`);
  }
  return map;
}
async function assertDepartment(m: EntityManager, id: number) {
  const [row] = await m.query('SELECT id FROM departments WHERE id = ?', [id]);
  if (!row) throw new ValidationError('Department not found');
}

interface IssueLineSpec { itemId: number; quantity: number; requestLineId?: number | null }
interface IssueSpec { fromStoreId: number; departmentId: number | null; toStoreId: number | null; issuedOn: string; notes: string | null; requestId: number | null; lines: IssueLineSpec[] }

/** Shared issue / transfer-out core. Consumes stock FEFO under row locks and writes ledger rows. */
async function performIssue(m: EntityManager, spec: IssueSpec, userId: number) {
  await activeStore(m, spec.fromStoreId, 'Issuing store');
  if (spec.toStoreId != null) await activeStore(m, spec.toStoreId, 'Destination store');
  if (spec.departmentId != null) await assertDepartment(m, spec.departmentId);
  const items = await activeItems(m, [...new Set(spec.lines.map((l) => l.itemId))]);
  const transfer = spec.toStoreId != null;
  const number = transfer ? await nextSequenceNumber(m, 'STORE_TRF', 'STRF') : await nextSequenceNumber(m, 'STORE_ISS', 'SISS');
  const issue = await m.getRepository(StoreIssue).save(m.getRepository(StoreIssue).create({
    issueNumber: number, issueType: transfer ? 'transfer' : 'department', requestId: spec.requestId, fromStoreId: spec.fromStoreId, toStoreId: spec.toStoreId,
    departmentId: spec.departmentId, status: transfer ? 'in_transit' : 'issued', issuedOn: spec.issuedOn, totalValue: '0.00', notes: spec.notes, issuedByUserId: userId,
  }));
  let total = 0;
  for (const line of spec.lines) {
    const item = items.get(line.itemId)!;
    const allocations = await allocateFefo(m, spec.fromStoreId, line.itemId, line.quantity, spec.issuedOn, `${item.code} ${item.name}`);
    for (const { batch, quantity } of allocations) {
      await moveBatch(m, batch, -quantity);
      const value = lineTotal(quantity, batch.unitCost);
      total += paise(value);
      await m.getRepository(StoreIssueLine).insert({ issueId: issue.id, requestLineId: line.requestLineId ?? null, itemId: line.itemId, batchId: batch.id, quantity, unitCost: batch.unitCost, lineTotal: value, returnedQty: 0 });
      await writeLedger(m, { batch, movementType: transfer ? 'transfer_out' : 'issue', referenceType: 'store_issue', referenceId: issue.id, referenceNumber: number, qtyOut: quantity, movementDate: spec.issuedOn, notes: spec.notes, userId });
    }
  }
  issue.totalValue = fromPaise(total);
  await m.getRepository(StoreIssue).update({ id: issue.id }, { totalValue: issue.totalValue });
  return issue;
}

function requestStatus(lines: StoreRequestLine[]) {
  if (lines.every((l) => l.issuedQty >= l.requestedQty)) return 'issued' as const;
  return lines.some((l) => l.issuedQty > 0) ? 'partially_issued' as const : 'pending' as const;
}

export const storeMovementsService = {
  // ---------- GRN ----------
  async listGrns(query: GrnQuery) {
    const where: string[] = []; const params: unknown[] = [];
    dateFilters('g', 'received_on', query, 'g.store_id = ?', where, params);
    if (query.status) { where.push('g.status = ?'); params.push(query.status); }
    if (query.search) { where.push('(g.grn_number LIKE ? OR sp.name LIKE ? OR g.supplier_invoice_no LIKE ?)'); params.push(like(query.search), like(query.search), like(query.search)); }
    const rows = await q(`SELECT g.id, g.grn_number AS grnNumber, DATE_FORMAT(g.received_on,'%Y-%m-%d') AS receivedOn, g.store_id AS storeId, s.name AS storeName, g.supplier_id AS supplierId, sp.name AS supplierName,
      g.supplier_invoice_no AS supplierInvoiceNo, g.total_amount AS totalAmount, g.status FROM store_grns g JOIN store_locations s ON s.id = g.store_id JOIN suppliers sp ON sp.id = g.supplier_id
      ${whereSql(where)} ORDER BY g.id DESC LIMIT 500`, params);
    return rows.map((r) => ({ ...r, totalAmount: num(r.totalAmount) }));
  },
  async getGrn(id: number) {
    const [grn] = await q(`SELECT g.id, g.grn_number AS grnNumber, DATE_FORMAT(g.received_on,'%Y-%m-%d') AS receivedOn, g.store_id AS storeId, s.name AS storeName, g.supplier_id AS supplierId, sp.name AS supplierName,
      g.supplier_invoice_no AS supplierInvoiceNo, g.total_amount AS totalAmount, g.status, g.notes, g.cancel_reason AS cancelReason, g.cancelled_at AS cancelledAt, u.full_name AS createdByName, cu.full_name AS cancelledByName, g.created_at AS createdAt
      FROM store_grns g JOIN store_locations s ON s.id = g.store_id JOIN suppliers sp ON sp.id = g.supplier_id LEFT JOIN users u ON u.id = g.created_by_user_id LEFT JOIN users cu ON cu.id = g.cancelled_by_user_id WHERE g.id = ?`, [id]);
    if (!grn) throw new NotFoundError('GRN not found');
    const lines = await q(`SELECT l.id, l.item_id AS itemId, i.code AS itemCode, i.name AS itemName, i.unit, l.batch_id AS batchId, l.batch_no AS batchNo, DATE_FORMAT(l.expiry_date,'%Y-%m-%d') AS expiryDate,
      l.quantity, l.returned_qty AS returnedQty, l.unit_cost AS unitCost, l.line_total AS lineTotal, b.quantity AS batchBalance
      FROM store_grn_lines l JOIN store_items i ON i.id = l.item_id JOIN store_batches b ON b.id = l.batch_id WHERE l.grn_id = ? ORDER BY l.id`, [id]);
    const returns = await q(`SELECT r.id, r.return_number AS returnNumber, DATE_FORMAT(r.returned_on,'%Y-%m-%d') AS returnedOn, r.total_value AS totalValue, r.reason FROM store_returns r WHERE r.grn_id = ? ORDER BY r.id`, [id]);
    return {
      ...grn, totalAmount: num(grn.totalAmount),
      lines: lines.map((l) => ({ ...l, quantity: num(l.quantity), returnedQty: num(l.returnedQty), unitCost: num(l.unitCost), lineTotal: num(l.lineTotal), batchBalance: num(l.batchBalance) })),
      returns: returns.map((r) => ({ ...r, totalValue: num(r.totalValue) })),
    };
  },
  async createGrn(input: GrnInput, userId: number) {
    const id = await AppDataSource.transaction(async (m) => {
      await activeStore(m, input.storeId);
      const [supplier] = await m.query('SELECT id, is_active AS isActive FROM suppliers WHERE id = ?', [input.supplierId]);
      if (!supplier) throw new ValidationError('Supplier not found');
      if (!Number(supplier.isActive)) throw new ValidationError('Supplier is inactive');
      await activeItems(m, [...new Set(input.lines.map((l) => l.itemId))]);
      const number = await nextSequenceNumber(m, 'STORE_GRN', 'SGRN');
      const total = input.lines.reduce((sum, l) => sum + paise(lineTotal(l.quantity, l.unitCost)), 0);
      const grn = await m.getRepository(StoreGrn).save(m.getRepository(StoreGrn).create({
        grnNumber: number, storeId: input.storeId, supplierId: input.supplierId, receivedOn: input.receivedOn, supplierInvoiceNo: input.supplierInvoiceNo || null,
        totalAmount: fromPaise(total), status: 'received', notes: input.notes || null, createdByUserId: userId,
      }));
      for (const line of input.lines) {
        const unitCost = line.unitCost.toFixed(2);
        const batch = await m.getRepository(StoreBatch).save(m.getRepository(StoreBatch).create({
          storeId: input.storeId, itemId: line.itemId, batchNo: line.batchNo || null, expiryDate: line.expiryDate || null, unitCost, quantity: line.quantity,
          receivedOn: input.receivedOn, sourceType: 'grn', sourceId: grn.id,
        }));
        await m.getRepository(StoreGrnLine).insert({ grnId: grn.id, itemId: line.itemId, batchId: batch.id, batchNo: batch.batchNo, expiryDate: batch.expiryDate, quantity: line.quantity, unitCost, lineTotal: lineTotal(line.quantity, unitCost), returnedQty: 0 });
        await writeLedger(m, { batch, movementType: 'grn', referenceType: 'store_grn', referenceId: grn.id, referenceNumber: number, qtyIn: line.quantity, movementDate: input.receivedOn, userId });
      }
      return grn.id;
    });
    return this.getGrn(id);
  },
  /** A GRN can be cancelled only while every batch it created is untouched (no issue, return, transfer or adjustment). */
  async cancelGrn(id: number, reason: string, userId: number) {
    await AppDataSource.transaction(async (m) => {
      const grn = await lockRow(m, StoreGrn, id, 'GRN');
      if (grn.status !== 'received') throw new ConflictError('GRN is already cancelled');
      const lines = await m.getRepository(StoreGrnLine).find({ where: { grnId: id }, order: { id: 'ASC' } });
      const today = new Date().toISOString().slice(0, 10);
      for (const line of lines) {
        const batch = await lockBatch(m, line.batchId);
        const [moved] = await m.query("SELECT COUNT(*) AS n FROM store_stock_ledger WHERE batch_id = ? AND movement_type <> 'grn'", [batch.id]);
        if (num(moved?.n) > 0 || batch.quantity !== line.quantity) throw new ConflictError(`Stock from this GRN has already moved (batch ${batch.batchNo ?? batch.id}); it cannot be cancelled`);
        await moveBatch(m, batch, -line.quantity);
        await writeLedger(m, { batch, movementType: 'grn_cancel', referenceType: 'store_grn', referenceId: grn.id, referenceNumber: grn.grnNumber, qtyOut: line.quantity, movementDate: today, notes: reason, userId });
      }
      await m.getRepository(StoreGrn).update({ id }, { status: 'cancelled', cancelReason: reason, cancelledByUserId: userId, cancelledAt: new Date() });
    });
    return this.getGrn(id);
  },
  async createPurchaseReturn(grnId: number, input: PurchaseReturnInput, userId: number) {
    const returnId = await AppDataSource.transaction(async (m) => {
      const grn = await lockRow(m, StoreGrn, grnId, 'GRN');
      if (grn.status !== 'received') throw new ConflictError('Cannot return goods against a cancelled GRN');
      assertDateOrder(grn.receivedOn, input.returnedOn, 'Return date cannot precede the GRN date');
      const grnLines = await m.getRepository(StoreGrnLine).createQueryBuilder('l').setLock('pessimistic_write').where('l.grn_id = :grnId', { grnId }).getMany();
      const lineMap = new Map(grnLines.map((l) => [l.id, l]));
      const number = await nextSequenceNumber(m, 'STORE_PRT', 'SPRT');
      const ret = await m.getRepository(StoreReturn).save(m.getRepository(StoreReturn).create({
        returnNumber: number, returnType: 'purchase', grnId, issueId: null, storeId: grn.storeId, supplierId: grn.supplierId, departmentId: null, returnedOn: input.returnedOn, totalValue: '0.00', reason: input.reason, createdByUserId: userId,
      }));
      let total = 0;
      for (const req of input.lines) {
        const line = lineMap.get(req.grnLineId);
        if (!line) throw new ValidationError(`GRN line ${req.grnLineId} does not belong to this GRN`);
        if (req.quantity > line.quantity - line.returnedQty) throw new ConflictError(`Return quantity exceeds the received balance (${line.quantity - line.returnedQty}) for GRN line ${line.id}`);
        const batch = await lockBatch(m, line.batchId);
        await moveBatch(m, batch, -req.quantity);
        await m.getRepository(StoreGrnLine).update({ id: line.id }, { returnedQty: line.returnedQty + req.quantity });
        const value = lineTotal(req.quantity, line.unitCost);
        total += paise(value);
        await m.getRepository(StoreReturnLine).insert({ returnId: ret.id, grnLineId: line.id, issueLineId: null, itemId: line.itemId, batchId: batch.id, quantity: req.quantity, unitCost: line.unitCost, lineTotal: value });
        await writeLedger(m, { batch, movementType: 'purchase_return', referenceType: 'store_return', referenceId: ret.id, referenceNumber: number, qtyOut: req.quantity, movementDate: input.returnedOn, notes: input.reason, userId });
      }
      await m.getRepository(StoreReturn).update({ id: ret.id }, { totalValue: fromPaise(total) });
      return ret.id;
    });
    return this.getReturn(returnId);
  },
  async listReturns(type: 'purchase' | 'issue', query: { from?: string; to?: string; storeId?: number }) {
    const where = ['r.return_type = ?']; const params: unknown[] = [type];
    dateFilters('r', 'returned_on', query, 'r.store_id = ?', where, params);
    const rows = await q(`SELECT r.id, r.return_number AS returnNumber, r.return_type AS returnType, DATE_FORMAT(r.returned_on,'%Y-%m-%d') AS returnedOn, s.name AS storeName, sp.name AS supplierName, d.name AS departmentName,
      g.grn_number AS grnNumber, si.issue_number AS issueNumber, r.total_value AS totalValue, r.reason FROM store_returns r JOIN store_locations s ON s.id = r.store_id LEFT JOIN suppliers sp ON sp.id = r.supplier_id
      LEFT JOIN departments d ON d.id = r.department_id LEFT JOIN store_grns g ON g.id = r.grn_id LEFT JOIN store_issues si ON si.id = r.issue_id ${whereSql(where)} ORDER BY r.id DESC LIMIT 500`, params);
    return rows.map((r) => ({ ...r, totalValue: num(r.totalValue) }));
  },
  async getReturn(id: number) {
    const [ret] = await q(`SELECT r.id, r.return_number AS returnNumber, r.return_type AS returnType, DATE_FORMAT(r.returned_on,'%Y-%m-%d') AS returnedOn, r.store_id AS storeId, s.name AS storeName, sp.name AS supplierName, d.name AS departmentName,
      r.grn_id AS grnId, g.grn_number AS grnNumber, r.issue_id AS issueId, si.issue_number AS issueNumber, r.total_value AS totalValue, r.reason, u.full_name AS createdByName, r.created_at AS createdAt
      FROM store_returns r JOIN store_locations s ON s.id = r.store_id LEFT JOIN suppliers sp ON sp.id = r.supplier_id LEFT JOIN departments d ON d.id = r.department_id
      LEFT JOIN store_grns g ON g.id = r.grn_id LEFT JOIN store_issues si ON si.id = r.issue_id LEFT JOIN users u ON u.id = r.created_by_user_id WHERE r.id = ?`, [id]);
    if (!ret) throw new NotFoundError('Return not found');
    const lines = await q(`SELECT l.id, i.code AS itemCode, i.name AS itemName, i.unit, b.batch_no AS batchNo, l.quantity, l.unit_cost AS unitCost, l.line_total AS lineTotal
      FROM store_return_lines l JOIN store_items i ON i.id = l.item_id JOIN store_batches b ON b.id = l.batch_id WHERE l.return_id = ? ORDER BY l.id`, [id]);
    return { ...ret, totalValue: num(ret.totalValue), lines: lines.map((l) => ({ ...l, quantity: num(l.quantity), unitCost: num(l.unitCost), lineTotal: num(l.lineTotal) })) };
  },

  // ---------- Requests ----------
  async listRequests(query: RequestQuery) {
    const where: string[] = []; const params: unknown[] = [];
    dateFilters('r', 'requested_on', query, 'r.from_store_id = ?', where, params);
    if (query.status === 'open') where.push("r.status IN ('pending','partially_issued')");
    else if (query.status) { where.push('r.status = ?'); params.push(query.status); }
    if (query.departmentId) { where.push('r.department_id = ?'); params.push(query.departmentId); }
    if (query.search) { where.push('r.request_number LIKE ?'); params.push(like(query.search)); }
    return q(`SELECT r.id, r.request_number AS requestNumber, DATE_FORMAT(r.requested_on,'%Y-%m-%d') AS requestedOn, r.status, r.from_store_id AS fromStoreId, fs.name AS fromStoreName,
      r.department_id AS departmentId, d.name AS departmentName, r.to_store_id AS toStoreId, ts.name AS toStoreName, u.full_name AS requestedByName,
      (SELECT COUNT(*) FROM store_request_lines l WHERE l.request_id = r.id) AS lineCount
      FROM store_requests r JOIN store_locations fs ON fs.id = r.from_store_id LEFT JOIN departments d ON d.id = r.department_id LEFT JOIN store_locations ts ON ts.id = r.to_store_id
      LEFT JOIN users u ON u.id = r.requested_by_user_id ${whereSql(where)} ORDER BY r.id DESC LIMIT 500`, params).then((rows) => rows.map((r) => ({ ...r, lineCount: num(r.lineCount) })));
  },
  async getRequest(id: number) {
    const [request] = await q(`SELECT r.id, r.request_number AS requestNumber, DATE_FORMAT(r.requested_on,'%Y-%m-%d') AS requestedOn, r.status, r.from_store_id AS fromStoreId, fs.name AS fromStoreName,
      r.department_id AS departmentId, d.name AS departmentName, r.to_store_id AS toStoreId, ts.name AS toStoreName, r.notes, r.cancel_reason AS cancelReason, u.full_name AS requestedByName
      FROM store_requests r JOIN store_locations fs ON fs.id = r.from_store_id LEFT JOIN departments d ON d.id = r.department_id LEFT JOIN store_locations ts ON ts.id = r.to_store_id
      LEFT JOIN users u ON u.id = r.requested_by_user_id WHERE r.id = ?`, [id]);
    if (!request) throw new NotFoundError('Store request not found');
    const lines = await q(`SELECT l.id, l.item_id AS itemId, i.code AS itemCode, i.name AS itemName, i.unit, l.requested_qty AS requestedQty, l.issued_qty AS issuedQty,
      (SELECT COALESCE(SUM(b.quantity),0) FROM store_batches b WHERE b.store_id = ? AND b.item_id = l.item_id AND b.quantity > 0 AND (b.expiry_date IS NULL OR b.expiry_date >= CURDATE())) AS availableQty
      FROM store_request_lines l JOIN store_items i ON i.id = l.item_id WHERE l.request_id = ? ORDER BY l.id`, [request.fromStoreId, id]);
    const issues = await q(`SELECT id, issue_number AS issueNumber, DATE_FORMAT(issued_on,'%Y-%m-%d') AS issuedOn, status, total_value AS totalValue FROM store_issues WHERE request_id = ? ORDER BY id`, [id]);
    return {
      ...request,
      lines: lines.map((l) => ({ ...l, requestedQty: num(l.requestedQty), issuedQty: num(l.issuedQty), pendingQty: num(l.requestedQty) - num(l.issuedQty), availableQty: num(l.availableQty) })),
      issues: issues.map((i) => ({ ...i, totalValue: num(i.totalValue) })),
    };
  },
  async createRequest(input: RequestInput, userId: number) {
    const id = await AppDataSource.transaction(async (m) => {
      await activeStore(m, input.fromStoreId, 'Issuing store');
      if (input.toStoreId != null) {
        if (input.toStoreId === input.fromStoreId) throw new ValidationError('Requesting store must differ from the issuing store');
        await activeStore(m, input.toStoreId, 'Requesting store');
      }
      if (input.departmentId != null) await assertDepartment(m, input.departmentId);
      await activeItems(m, input.lines.map((l) => l.itemId));
      const number = await nextSequenceNumber(m, 'STORE_REQ', 'SREQ');
      const request = await m.getRepository(StoreRequest).save(m.getRepository(StoreRequest).create({
        requestNumber: number, fromStoreId: input.fromStoreId, departmentId: input.departmentId ?? null, toStoreId: input.toStoreId ?? null, status: 'pending',
        requestedOn: input.requestedOn, notes: input.notes || null, requestedByUserId: userId,
      }));
      await m.getRepository(StoreRequestLine).insert(input.lines.map((l) => ({ requestId: request.id, itemId: l.itemId, requestedQty: l.quantity, issuedQty: 0 })));
      return request.id;
    });
    return this.getRequest(id);
  },
  async cancelRequest(id: number, reason: string, userId: number) {
    await AppDataSource.transaction(async (m) => {
      const request = await lockRow(m, StoreRequest, id, 'Store request');
      if (request.status === 'issued' || request.status === 'cancelled') throw new ConflictError(`A ${request.status} request cannot be cancelled`);
      await m.getRepository(StoreRequest).update({ id }, { status: 'cancelled', cancelReason: reason, cancelledByUserId: userId, cancelledAt: new Date() });
    });
    return this.getRequest(id);
  },
  /** Issues all or part of the outstanding quantities on a request. */
  async issueRequest(id: number, input: IssueRequestInput, userId: number) {
    const issueId = await AppDataSource.transaction(async (m) => {
      const request = await lockRow(m, StoreRequest, id, 'Store request');
      if (request.status !== 'pending' && request.status !== 'partially_issued') throw new ConflictError(`Cannot issue against a ${request.status} request`);
      assertDateOrder(request.requestedOn, input.issuedOn, 'Issue date cannot precede the request date');
      const lines = await m.getRepository(StoreRequestLine).createQueryBuilder('l').setLock('pessimistic_write').where('l.request_id = :id', { id }).getMany();
      const lineMap = new Map(lines.map((l) => [l.id, l]));
      const specs: IssueLineSpec[] = [];
      for (const req of input.lines) {
        const line = lineMap.get(req.requestLineId);
        if (!line) throw new ValidationError(`Request line ${req.requestLineId} does not belong to this request`);
        if (req.quantity > line.requestedQty - line.issuedQty) throw new ConflictError(`Issue quantity exceeds the pending quantity (${line.requestedQty - line.issuedQty}) for request line ${line.id}`);
        specs.push({ itemId: line.itemId, quantity: req.quantity, requestLineId: line.id });
        line.issuedQty += req.quantity;
      }
      const issue = await performIssue(m, { fromStoreId: request.fromStoreId, departmentId: request.departmentId, toStoreId: request.toStoreId, issuedOn: input.issuedOn, notes: input.notes || null, requestId: request.id, lines: specs }, userId);
      for (const line of lines) await m.getRepository(StoreRequestLine).update({ id: line.id }, { issuedQty: line.issuedQty });
      await m.getRepository(StoreRequest).update({ id }, { status: requestStatus(lines) });
      return issue.id;
    });
    return this.getIssue(issueId);
  },

  // ---------- Issues & transfers ----------
  async listIssues(query: IssueQuery) {
    const where: string[] = []; const params: unknown[] = [];
    dateFilters('si', 'issued_on', query, '(si.from_store_id = ? OR si.to_store_id = ?)', where, params);
    if (query.storeId) params.push(query.storeId);
    if (query.type) { where.push('si.issue_type = ?'); params.push(query.type); }
    if (query.status) { where.push('si.status = ?'); params.push(query.status); }
    if (query.departmentId) { where.push('si.department_id = ?'); params.push(query.departmentId); }
    if (query.search) { where.push('(si.issue_number LIKE ? OR r.request_number LIKE ?)'); params.push(like(query.search), like(query.search)); }
    const rows = await q(`SELECT si.id, si.issue_number AS issueNumber, si.issue_type AS issueType, DATE_FORMAT(si.issued_on,'%Y-%m-%d') AS issuedOn, si.status, si.from_store_id AS fromStoreId, fs.name AS fromStoreName,
      si.to_store_id AS toStoreId, ts.name AS toStoreName, si.department_id AS departmentId, d.name AS departmentName, r.request_number AS requestNumber, si.total_value AS totalValue
      FROM store_issues si JOIN store_locations fs ON fs.id = si.from_store_id LEFT JOIN store_locations ts ON ts.id = si.to_store_id LEFT JOIN departments d ON d.id = si.department_id
      LEFT JOIN store_requests r ON r.id = si.request_id ${whereSql(where)} ORDER BY si.id DESC LIMIT 500`, params);
    return rows.map((r) => ({ ...r, totalValue: num(r.totalValue) }));
  },
  async getIssue(id: number) {
    const [issue] = await q(`SELECT si.id, si.issue_number AS issueNumber, si.issue_type AS issueType, DATE_FORMAT(si.issued_on,'%Y-%m-%d') AS issuedOn, si.status, si.from_store_id AS fromStoreId, fs.name AS fromStoreName,
      si.to_store_id AS toStoreId, ts.name AS toStoreName, si.department_id AS departmentId, d.name AS departmentName, si.request_id AS requestId, r.request_number AS requestNumber, si.total_value AS totalValue,
      si.notes, si.cancel_reason AS cancelReason, si.cancelled_at AS cancelledAt, si.received_at AS receivedAt, u.full_name AS issuedByName, ru.full_name AS receivedByName, cu.full_name AS cancelledByName
      FROM store_issues si JOIN store_locations fs ON fs.id = si.from_store_id LEFT JOIN store_locations ts ON ts.id = si.to_store_id LEFT JOIN departments d ON d.id = si.department_id
      LEFT JOIN store_requests r ON r.id = si.request_id LEFT JOIN users u ON u.id = si.issued_by_user_id LEFT JOIN users ru ON ru.id = si.received_by_user_id LEFT JOIN users cu ON cu.id = si.cancelled_by_user_id WHERE si.id = ?`, [id]);
    if (!issue) throw new NotFoundError('Store issue not found');
    const lines = await q(`SELECT l.id, l.item_id AS itemId, i.code AS itemCode, i.name AS itemName, i.unit, l.batch_id AS batchId, b.batch_no AS batchNo, DATE_FORMAT(b.expiry_date,'%Y-%m-%d') AS expiryDate,
      l.quantity, l.returned_qty AS returnedQty, l.unit_cost AS unitCost, l.line_total AS lineTotal, l.received_batch_id AS receivedBatchId
      FROM store_issue_lines l JOIN store_items i ON i.id = l.item_id JOIN store_batches b ON b.id = l.batch_id WHERE l.issue_id = ? ORDER BY l.id`, [id]);
    const returns = await q(`SELECT id, return_number AS returnNumber, DATE_FORMAT(returned_on,'%Y-%m-%d') AS returnedOn, total_value AS totalValue, reason FROM store_returns WHERE issue_id = ? ORDER BY id`, [id]);
    return {
      ...issue, totalValue: num(issue.totalValue),
      lines: lines.map((l) => ({ ...l, quantity: num(l.quantity), returnedQty: num(l.returnedQty), unitCost: num(l.unitCost), lineTotal: num(l.lineTotal) })),
      returns: returns.map((r) => ({ ...r, totalValue: num(r.totalValue) })),
    };
  },
  /** Direct issue to a department, or transfer to another store when `toStoreId` is given. */
  async createIssue(input: IssueInput, userId: number) {
    const issue = await AppDataSource.transaction((m) => performIssue(m, {
      fromStoreId: input.fromStoreId, departmentId: input.departmentId ?? null, toStoreId: input.toStoreId ?? null, issuedOn: input.issuedOn, notes: input.notes || null, requestId: null, lines: input.lines,
    }, userId));
    return this.getIssue(issue.id);
  },
  async receiveTransfer(id: number, receivedOn: string, userId: number) {
    await AppDataSource.transaction(async (m) => {
      const issue = await lockRow(m, StoreIssue, id, 'Store transfer');
      if (issue.issueType !== 'transfer') throw new ConflictError('Only transfers are received');
      if (issue.status !== 'in_transit') throw new ConflictError(`Transfer is already ${issue.status.replace('_', ' ')}`);
      assertDateOrder(issue.issuedOn, receivedOn, 'Receive date cannot precede the transfer date');
      const target = await activeStore(m, issue.toStoreId!, 'Destination store');
      const lines = await m.getRepository(StoreIssueLine).find({ where: { issueId: id }, order: { id: 'ASC' } });
      for (const line of lines) {
        const source = await m.getRepository(StoreBatch).findOneByOrFail({ id: line.batchId });
        const batch = await m.getRepository(StoreBatch).save(m.getRepository(StoreBatch).create({
          storeId: target.id, itemId: line.itemId, batchNo: source.batchNo, expiryDate: source.expiryDate, unitCost: line.unitCost, quantity: line.quantity, receivedOn, sourceType: 'transfer', sourceId: issue.id,
        }));
        await m.getRepository(StoreIssueLine).update({ id: line.id }, { receivedBatchId: batch.id });
        await writeLedger(m, { batch, movementType: 'transfer_in', referenceType: 'store_issue', referenceId: issue.id, referenceNumber: issue.issueNumber, qtyIn: line.quantity, movementDate: receivedOn, userId });
      }
      await m.getRepository(StoreIssue).update({ id }, { status: 'received', receivedByUserId: userId, receivedAt: new Date() });
    });
    return this.getIssue(id);
  },
  /** Cancels a department issue (before any return) or an in-transit transfer, restoring stock to the source batches. */
  async cancelIssue(id: number, reason: string, userId: number) {
    await AppDataSource.transaction(async (m) => {
      const issue = await lockRow(m, StoreIssue, id, 'Store issue');
      if (issue.status === 'cancelled') throw new ConflictError('Issue is already cancelled');
      if (issue.status === 'received') throw new ConflictError('A received transfer cannot be cancelled; transfer the stock back instead');
      const lines = await m.getRepository(StoreIssueLine).find({ where: { issueId: id }, order: { id: 'ASC' } });
      if (lines.some((l) => l.returnedQty > 0)) throw new ConflictError('Issue has returns recorded and cannot be cancelled');
      const request = issue.requestId ? await lockRow(m, StoreRequest, issue.requestId, 'Store request') : null;
      const requestLines = request ? await m.getRepository(StoreRequestLine).createQueryBuilder('l').setLock('pessimistic_write').where('l.request_id = :id', { id: request.id }).getMany() : [];
      const today = new Date().toISOString().slice(0, 10);
      for (const line of lines) {
        const batch = await lockBatch(m, line.batchId);
        await moveBatch(m, batch, line.quantity);
        await writeLedger(m, { batch, movementType: issue.issueType === 'transfer' ? 'transfer_cancel' : 'issue_cancel', referenceType: 'store_issue', referenceId: issue.id, referenceNumber: issue.issueNumber, qtyIn: line.quantity, movementDate: today, notes: reason, userId });
        const rl = requestLines.find((r) => r.id === line.requestLineId);
        if (rl) rl.issuedQty = Math.max(0, rl.issuedQty - line.quantity);
      }
      if (request) {
        for (const rl of requestLines) await m.getRepository(StoreRequestLine).update({ id: rl.id }, { issuedQty: rl.issuedQty });
        if (request.status !== 'cancelled') await m.getRepository(StoreRequest).update({ id: request.id }, { status: requestStatus(requestLines) });
      }
      await m.getRepository(StoreIssue).update({ id }, { status: 'cancelled', cancelReason: reason, cancelledByUserId: userId, cancelledAt: new Date() });
    });
    return this.getIssue(id);
  },
  /** Department returns unused goods; stock goes back into the original source batch. */
  async createIssueReturn(id: number, input: IssueReturnInput, userId: number) {
    const returnId = await AppDataSource.transaction(async (m) => {
      const issue = await lockRow(m, StoreIssue, id, 'Store issue');
      if (issue.issueType !== 'department' || issue.status !== 'issued') throw new ConflictError('Returns are accepted only against active department issues');
      assertDateOrder(issue.issuedOn, input.returnedOn, 'Return date cannot precede the issue date');
      const lines = await m.getRepository(StoreIssueLine).createQueryBuilder('l').setLock('pessimistic_write').where('l.issue_id = :id', { id }).getMany();
      const lineMap = new Map(lines.map((l) => [l.id, l]));
      const number = await nextSequenceNumber(m, 'STORE_IRT', 'SIRT');
      const ret = await m.getRepository(StoreReturn).save(m.getRepository(StoreReturn).create({
        returnNumber: number, returnType: 'issue', grnId: null, issueId: id, storeId: issue.fromStoreId, supplierId: null, departmentId: issue.departmentId, returnedOn: input.returnedOn, totalValue: '0.00', reason: input.reason, createdByUserId: userId,
      }));
      let total = 0;
      for (const req of input.lines) {
        const line = lineMap.get(req.issueLineId);
        if (!line) throw new ValidationError(`Issue line ${req.issueLineId} does not belong to this issue`);
        if (req.quantity > line.quantity - line.returnedQty) throw new ConflictError(`Return quantity exceeds the issued balance (${line.quantity - line.returnedQty}) for issue line ${line.id}`);
        const batch = await lockBatch(m, line.batchId);
        await moveBatch(m, batch, req.quantity);
        await m.getRepository(StoreIssueLine).update({ id: line.id }, { returnedQty: line.returnedQty + req.quantity });
        const value = lineTotal(req.quantity, line.unitCost);
        total += paise(value);
        await m.getRepository(StoreReturnLine).insert({ returnId: ret.id, grnLineId: null, issueLineId: line.id, itemId: line.itemId, batchId: batch.id, quantity: req.quantity, unitCost: line.unitCost, lineTotal: value });
        await writeLedger(m, { batch, movementType: 'issue_return', referenceType: 'store_return', referenceId: ret.id, referenceNumber: number, qtyIn: req.quantity, movementDate: input.returnedOn, notes: input.reason, userId });
      }
      await m.getRepository(StoreReturn).update({ id: ret.id }, { totalValue: fromPaise(total) });
      return ret.id;
    });
    return this.getReturn(returnId);
  },

  // ---------- Adjustments ----------
  async listAdjustments(query: AdjustmentQuery) {
    const where: string[] = []; const params: unknown[] = [];
    dateFilters('a', 'adjusted_on', query, 'a.store_id = ?', where, params);
    if (query.search) { where.push('(a.adjustment_number LIKE ? OR i.name LIKE ? OR i.code LIKE ?)'); params.push(like(query.search), like(query.search), like(query.search)); }
    const rows = await q(`SELECT a.id, a.adjustment_number AS adjustmentNumber, DATE_FORMAT(a.adjusted_on,'%Y-%m-%d') AS adjustedOn, s.name AS storeName, i.code AS itemCode, i.name AS itemName, b.batch_no AS batchNo,
      a.previous_qty AS previousQty, a.new_qty AS newQty, a.unit_cost AS unitCost, a.reason, u.full_name AS approvedByName
      FROM store_adjustments a JOIN store_locations s ON s.id = a.store_id JOIN store_items i ON i.id = a.item_id JOIN store_batches b ON b.id = a.batch_id LEFT JOIN users u ON u.id = a.approved_by_user_id
      ${whereSql(where)} ORDER BY a.id DESC LIMIT 500`, params);
    return rows.map((r) => ({ ...r, previousQty: num(r.previousQty), newQty: num(r.newQty), unitCost: num(r.unitCost), difference: num(r.newQty) - num(r.previousQty), valueImpact: Math.round((num(r.newQty) - num(r.previousQty)) * num(r.unitCost) * 100) / 100 }));
  },
  async createAdjustment(input: AdjustmentInput, userId: number) {
    const id = await AppDataSource.transaction(async (m) => {
      const batch = await lockBatch(m, input.batchId);
      if (batch.quantity === input.newQuantity) throw new ValidationError('New quantity equals the current quantity; nothing to adjust');
      assertDateOrder(batch.receivedOn, input.adjustedOn, 'Adjustment date cannot precede the batch receipt date');
      const previous = batch.quantity;
      const number = await nextSequenceNumber(m, 'STORE_ADJ', 'SADJ');
      const adjustment = await m.getRepository(StoreAdjustment).save(m.getRepository(StoreAdjustment).create({
        adjustmentNumber: number, storeId: batch.storeId, itemId: batch.itemId, batchId: batch.id, previousQty: previous, newQty: input.newQuantity, unitCost: batch.unitCost, reason: input.reason, adjustedOn: input.adjustedOn, approvedByUserId: userId,
      }));
      const delta = input.newQuantity - previous;
      await moveBatch(m, batch, delta);
      await writeLedger(m, { batch, movementType: 'adjustment', referenceType: 'store_adjustment', referenceId: adjustment.id, referenceNumber: number, qtyIn: Math.max(delta, 0), qtyOut: Math.max(-delta, 0), movementDate: input.adjustedOn, notes: input.reason, userId });
      return adjustment.id;
    });
    const [row] = (await this.listAdjustments({})).filter((a) => a.id === id);
    return row ?? { id };
  },
};
