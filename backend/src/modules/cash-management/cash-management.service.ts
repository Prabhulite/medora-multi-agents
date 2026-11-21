import { AppDataSource } from '../../config/data-source.js';
import { CashDrawer, CASH_METHODS } from '../../database/entities/CashDrawer.js';
import { CashDrawerAdjustment } from '../../database/entities/CashDrawerAdjustment.js';
import { CashDrawerHandover } from '../../database/entities/CashDrawerHandover.js';
import { CashDrawerLedgerEntry } from '../../database/entities/CashDrawerLedgerEntry.js';
import { CashDrawerTransaction } from '../../database/entities/CashDrawerTransaction.js';
import { CashDrawerTransfer } from '../../database/entities/CashDrawerTransfer.js';
import { PettyCashVoucher } from '../../database/entities/PettyCashVoucher.js';
import { User } from '../../database/entities/User.js';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import { nextSequenceNumber } from '../patients/services/number-sequence.service.js';
import {
  type Actor, assertActive, assertActiveUser, assertCustody, assertDifferentApprover, dayStart, drawerBalance, drawerLabels,
  fromCents, lockDrawer, lockRow, nextDay, num, postLedger, toCents, userNames,
} from './cash-management.shared.js';
import { pettyCashService } from './petty-cash.service.js';
import type { AdjustmentInput, CashTxnInput, DrawerInput, DrawerUpdate, HandoverInput, LedgerQuery, ListQuery, ReportRange, TransferInput } from './cash-management.validators.js';

const drawerRepo = () => AppDataSource.getRepository(CashDrawer);
const isDuplicate = (error: unknown) => (error as { code?: string }).code === 'ER_DUP_ENTRY';

async function serializeDrawers(drawers: CashDrawer[]) {
  const names = await userNames(drawers.map((d) => d.custodianUserId));
  return drawers.map((d) => ({
    ...d, custodianName: d.custodianUserId ? names.get(d.custodianUserId) ?? null : null,
    cashBalance: Number(d.cashBalance), chequeBalance: Number(d.chequeBalance), cardBalance: Number(d.cardBalance), slipBalance: Number(d.slipBalance),
  }));
}

async function serializeHandovers(rows: CashDrawerHandover[]) {
  const names = await userNames(rows.flatMap((h) => [h.fromUserId, h.toUserId, h.createdByUserId]));
  return rows.map((h) => ({
    ...h, fromUserName: h.fromUserId ? names.get(h.fromUserId) ?? null : null, toUserName: names.get(h.toUserId) ?? null, createdByName: h.createdByUserId ? names.get(h.createdByUserId) ?? null : null,
    expectedCash: Number(h.expectedCash), expectedCheque: Number(h.expectedCheque), expectedCard: Number(h.expectedCard), expectedSlip: Number(h.expectedSlip),
    countedCash: Number(h.countedCash), countedCheque: Number(h.countedCheque), countedCard: Number(h.countedCard), countedSlip: Number(h.countedSlip), varianceTotal: Number(h.varianceTotal),
  }));
}

async function serializeTxns(rows: CashDrawerTransaction[]) {
  const [names, drawers] = await Promise.all([userNames(rows.flatMap((t) => [t.createdByUserId, t.cancelRequestedByUserId, t.cancelledByUserId])), drawerLabels(rows.map((t) => t.drawerId))]);
  const name = (id: number | null) => (id ? names.get(id) ?? null : null);
  return rows.map((t) => ({ ...t, amount: Number(t.amount), drawerCode: drawers.get(t.drawerId)?.code ?? null, drawerName: drawers.get(t.drawerId)?.name ?? null, createdByName: name(t.createdByUserId), cancelRequestedByName: name(t.cancelRequestedByUserId), cancelledByName: name(t.cancelledByUserId) }));
}

async function serializeAdjustments(rows: CashDrawerAdjustment[]) {
  const [names, drawers] = await Promise.all([userNames(rows.flatMap((a) => [a.requestedByUserId, a.decidedByUserId])), drawerLabels(rows.map((a) => a.drawerId))]);
  return rows.map((a) => ({ ...a, balanceAtRequest: Number(a.balanceAtRequest), newBalance: Number(a.newBalance), amount: Number(a.amount), drawerCode: drawers.get(a.drawerId)?.code ?? null, drawerName: drawers.get(a.drawerId)?.name ?? null, requestedByName: a.requestedByUserId ? names.get(a.requestedByUserId) ?? null : null, decidedByName: a.decidedByUserId ? names.get(a.decidedByUserId) ?? null : null }));
}

async function serializeTransfers(rows: CashDrawerTransfer[]) {
  const [names, drawers] = await Promise.all([userNames(rows.flatMap((t) => [t.sentByUserId, t.receivedByUserId, t.cancelledByUserId])), drawerLabels(rows.flatMap((t) => [t.fromDrawerId, t.toDrawerId]))]);
  const name = (id: number | null) => (id ? names.get(id) ?? null : null);
  return rows.map((t) => ({ ...t, amount: Number(t.amount), fromDrawerCode: drawers.get(t.fromDrawerId)?.code ?? null, fromDrawerName: drawers.get(t.fromDrawerId)?.name ?? null, toDrawerCode: drawers.get(t.toDrawerId)?.code ?? null, toDrawerName: drawers.get(t.toDrawerId)?.name ?? null, sentByName: name(t.sentByUserId), receivedByName: name(t.receivedByUserId), cancelledByName: name(t.cancelledByUserId) }));
}

function applyDateRange<T extends { andWhere: (sql: string, params?: object) => T }>(qb: T, alias: string, query: { from?: string; to?: string }) {
  if (query.from) qb.andWhere(`${alias}.createdAt >= :from`, { from: dayStart(query.from) });
  if (query.to) qb.andWhere(`${alias}.createdAt < :to`, { to: nextDay(query.to) });
  return qb;
}

async function findTxn(id: number) { const t = await AppDataSource.getRepository(CashDrawerTransaction).findOneBy({ id }); if (!t) throw new NotFoundError('Cash transaction not found'); return t; }
async function findTransfer(id: number) { const t = await AppDataSource.getRepository(CashDrawerTransfer).findOneBy({ id }); if (!t) throw new NotFoundError('Fund transfer not found'); return t; }
async function findAdjustment(id: number) { const a = await AppDataSource.getRepository(CashDrawerAdjustment).findOneBy({ id }); if (!a) throw new NotFoundError('Drawer adjustment not found'); return a; }

export const cashManagementService = {
  async listUsers() {
    const users = await AppDataSource.getRepository(User).find({ select: { id: true, fullName: true, username: true }, where: { isActive: true }, order: { fullName: 'ASC' }, take: 500 });
    return users.map((u) => ({ id: u.id, fullName: u.fullName, username: u.username }));
  },

  // ---- Drawers ----
  async listDrawers() { return serializeDrawers(await drawerRepo().find({ order: { code: 'ASC' }, take: 500 })); },
  async getDrawer(id: number) {
    const drawer = await drawerRepo().findOneBy({ id });
    if (!drawer) throw new NotFoundError('Cash drawer not found');
    const handovers = await AppDataSource.getRepository(CashDrawerHandover).find({ where: { drawerId: id }, order: { createdAt: 'DESC', id: 'DESC' }, take: 20 });
    return { ...(await serializeDrawers([drawer]))[0], handovers: await serializeHandovers(handovers) };
  },
  async createDrawer(input: DrawerInput, userId: number) {
    if (await drawerRepo().findOneBy({ code: input.code })) throw new ConflictError('Drawer code already exists');
    if (input.custodianUserId) await assertActiveUser(AppDataSource.manager, input.custodianUserId, 'Custodian');
    try {
      const saved = await drawerRepo().save(drawerRepo().create({ code: input.code, name: input.name, location: input.location || null, custodianUserId: input.custodianUserId ?? null, notes: input.notes || null, status: 'active', cashBalance: '0.00', chequeBalance: '0.00', cardBalance: '0.00', slipBalance: '0.00', createdByUserId: userId }));
      return (await serializeDrawers([saved]))[0];
    } catch (error) { if (isDuplicate(error)) throw new ConflictError('Drawer code already exists'); throw error; }
  },
  async updateDrawer(id: number, input: DrawerUpdate) {
    return AppDataSource.transaction(async (manager) => {
      const drawer = await lockDrawer(manager, id);
      if (input.status === 'inactive' && CASH_METHODS.some((m) => drawerBalance(drawer, m) !== 0)) throw new ConflictError('Transfer out all balances before deactivating the drawer');
      if (input.status === 'inactive' && await manager.getRepository(CashDrawerTransfer).count({ where: [{ toDrawerId: id, status: 'sent' }] })) throw new ConflictError('Drawer has incoming transfers awaiting receipt');
      const patch: Partial<CashDrawer> = {};
      if (input.name !== undefined) patch.name = input.name;
      if (input.location !== undefined) patch.location = input.location || null;
      if (input.notes !== undefined) patch.notes = input.notes || null;
      if (input.status !== undefined) patch.status = input.status;
      await manager.getRepository(CashDrawer).update(id, patch);
      return (await serializeDrawers([{ ...drawer, ...patch } as CashDrawer]))[0];
    });
  },
  async handover(id: number, input: HandoverInput, actor: Actor) {
    const result = await AppDataSource.transaction(async (manager) => {
      const drawer = await lockDrawer(manager, id);
      assertActive(drawer);
      assertCustody(drawer, actor, 'hand it over');
      await assertActiveUser(manager, input.toUserId, 'Receiving user');
      if (drawer.custodianUserId === input.toUserId) throw new ConflictError('Drawer is already in the custody of this user');
      const expected = { cash: drawerBalance(drawer, 'cash'), cheque: drawerBalance(drawer, 'cheque'), card: drawerBalance(drawer, 'card'), slip: drawerBalance(drawer, 'slip') };
      const counted = { cash: toCents(input.counted.cash), cheque: toCents(input.counted.cheque), card: toCents(input.counted.card), slip: toCents(input.counted.slip) };
      if (input.denominations) {
        const denominationTotal = Object.entries(input.denominations).reduce((sum, [note, qty]) => sum + Number(note) * 100 * qty, 0);
        if (denominationTotal !== counted.cash) throw new ValidationError('Denomination count does not match counted cash');
      }
      const variance = CASH_METHODS.reduce((sum, m) => sum + counted[m] - expected[m], 0);
      if (CASH_METHODS.some((m) => counted[m] !== expected[m]) && !input.notes) throw new ValidationError('Explain the variance in the handover notes');
      const handoverNo = await nextSequenceNumber(manager, 'CMHO', 'CMHO');
      const saved = await manager.getRepository(CashDrawerHandover).save(manager.getRepository(CashDrawerHandover).create({
        handoverNo, drawerId: id, fromUserId: drawer.custodianUserId, toUserId: input.toUserId,
        expectedCash: fromCents(expected.cash), expectedCheque: fromCents(expected.cheque), expectedCard: fromCents(expected.card), expectedSlip: fromCents(expected.slip),
        countedCash: fromCents(counted.cash), countedCheque: fromCents(counted.cheque), countedCard: fromCents(counted.card), countedSlip: fromCents(counted.slip),
        varianceTotal: fromCents(variance), denominations: input.denominations ?? null, notes: input.notes || null, createdByUserId: actor.id,
      }));
      await manager.getRepository(CashDrawer).update(id, { custodianUserId: input.toUserId });
      return saved;
    });
    return (await serializeHandovers([result]))[0];
  },
  async listHandovers(query: ListQuery) {
    const qb = AppDataSource.getRepository(CashDrawerHandover).createQueryBuilder('h').orderBy('h.createdAt', 'DESC').addOrderBy('h.id', 'DESC').take(500);
    if (query.drawerId) qb.andWhere('h.drawerId = :drawerId', { drawerId: query.drawerId });
    if (query.search) qb.andWhere('h.handoverNo LIKE :s', { s: `%${query.search}%` });
    applyDateRange(qb, 'h', query);
    return serializeHandovers(await qb.getMany());
  },

  // ---- Cash in / out ----
  async listTransactions(query: ListQuery) {
    const qb = AppDataSource.getRepository(CashDrawerTransaction).createQueryBuilder('t').orderBy('t.createdAt', 'DESC').addOrderBy('t.id', 'DESC').take(500);
    if (query.drawerId) qb.andWhere('t.drawerId = :drawerId', { drawerId: query.drawerId });
    if (query.txnType) qb.andWhere('t.txnType = :txnType', { txnType: query.txnType });
    if (query.status) qb.andWhere('t.status = :status', { status: query.status });
    if (query.search) qb.andWhere('(t.txnNo LIKE :s OR t.category LIKE :s OR t.reason LIKE :s OR t.counterparty LIKE :s)', { s: `%${query.search}%` });
    applyDateRange(qb, 't', query);
    return serializeTxns(await qb.getMany());
  },
  async getTransaction(id: number) { return (await serializeTxns([await findTxn(id)]))[0]; },
  async createTransaction(input: CashTxnInput, actor: Actor) {
    const id = await AppDataSource.transaction(async (manager) => {
      const drawer = await lockDrawer(manager, input.drawerId);
      assertActive(drawer);
      assertCustody(drawer, actor, input.txnType === 'cash_in' ? 'receive cash into it' : 'pay cash out of it');
      const key = input.txnType === 'cash_in' ? 'CMIN' : 'CMOUT';
      const txnNo = await nextSequenceNumber(manager, key, key);
      const repo = manager.getRepository(CashDrawerTransaction);
      const saved = await repo.save(repo.create({ txnNo, drawerId: drawer.id, txnType: input.txnType, method: input.method, amount: input.amount.toFixed(2), category: input.category, reason: input.reason, counterparty: input.counterparty || null, status: 'completed', createdByUserId: actor.id }));
      const cents = toCents(input.amount);
      await postLedger(manager, drawer, { method: input.method, deltaCents: input.txnType === 'cash_in' ? cents : -cents, sourceType: input.txnType, sourceId: saved.id, referenceNo: txnNo, narration: `${input.category}: ${input.reason}`, userId: actor.id });
      return saved.id;
    });
    return this.getTransaction(id);
  },
  /** Cash-in cancellations reverse immediately; cash-out cancellations need approval by another approver. */
  async cancelTransaction(id: number, reason: string, actor: Actor) {
    await AppDataSource.transaction(async (manager) => {
      const txn = await lockRow(manager, CashDrawerTransaction, id, 'Cash transaction');
      if (txn.status !== 'completed') throw new ConflictError(`Transaction is already ${txn.status.replace('_', ' ')}`);
      const drawer = await lockDrawer(manager, txn.drawerId);
      assertCustody(drawer, actor, 'cancel its transactions');
      const now = new Date();
      if (txn.txnType === 'cash_in') {
        assertActive(drawer);
        await postLedger(manager, drawer, { method: txn.method, deltaCents: -toCents(txn.amount), sourceType: 'cash_in_cancel', sourceId: txn.id, referenceNo: txn.txnNo, narration: `Cancelled: ${reason}`, userId: actor.id });
        await manager.getRepository(CashDrawerTransaction).update(id, { status: 'cancelled', cancelReason: reason, cancelRequestedByUserId: actor.id, cancelRequestedAt: now, cancelledByUserId: actor.id, cancelledAt: now });
      } else {
        await manager.getRepository(CashDrawerTransaction).update(id, { status: 'cancel_requested', cancelReason: reason, cancelRequestedByUserId: actor.id, cancelRequestedAt: now, cancelRejectionNote: null });
      }
    });
    return this.getTransaction(id);
  },
  async approveTransactionCancel(id: number, actor: Actor) {
    await AppDataSource.transaction(async (manager) => {
      const txn = await lockRow(manager, CashDrawerTransaction, id, 'Cash transaction');
      if (txn.status !== 'cancel_requested') throw new ConflictError('No cancellation is pending for this transaction');
      assertDifferentApprover(txn.cancelRequestedByUserId, actor);
      const drawer = await lockDrawer(manager, txn.drawerId);
      assertActive(drawer);
      await postLedger(manager, drawer, { method: txn.method, deltaCents: toCents(txn.amount), sourceType: 'cash_out_cancel', sourceId: txn.id, referenceNo: txn.txnNo, narration: `Cancelled: ${txn.cancelReason ?? ''}`, userId: actor.id });
      await manager.getRepository(CashDrawerTransaction).update(id, { status: 'cancelled', cancelledByUserId: actor.id, cancelledAt: new Date() });
    });
    return this.getTransaction(id);
  },
  async rejectTransactionCancel(id: number, note: string | null | undefined, actor: Actor) {
    await AppDataSource.transaction(async (manager) => {
      const txn = await lockRow(manager, CashDrawerTransaction, id, 'Cash transaction');
      if (txn.status !== 'cancel_requested') throw new ConflictError('No cancellation is pending for this transaction');
      assertDifferentApprover(txn.cancelRequestedByUserId, actor);
      await manager.getRepository(CashDrawerTransaction).update(id, { status: 'completed', cancelRejectionNote: note || 'Cancellation rejected', cancelledByUserId: null, cancelledAt: null });
    });
    return this.getTransaction(id);
  },

  // ---- Adjustments ----
  async listAdjustments(query: ListQuery) {
    const qb = AppDataSource.getRepository(CashDrawerAdjustment).createQueryBuilder('a').orderBy('a.createdAt', 'DESC').addOrderBy('a.id', 'DESC').take(500);
    if (query.drawerId) qb.andWhere('a.drawerId = :drawerId', { drawerId: query.drawerId });
    if (query.status) qb.andWhere('a.status = :status', { status: query.status });
    if (query.search) qb.andWhere('(a.adjustmentNo LIKE :s OR a.reason LIKE :s)', { s: `%${query.search}%` });
    applyDateRange(qb, 'a', query);
    return serializeAdjustments(await qb.getMany());
  },
  async createAdjustment(input: AdjustmentInput, actor: Actor) {
    const saved = await AppDataSource.transaction(async (manager) => {
      const drawer = await lockDrawer(manager, input.drawerId);
      assertActive(drawer);
      assertCustody(drawer, actor, 'request an adjustment');
      const current = drawerBalance(drawer, input.method);
      const delta = toCents(input.newBalance) - current;
      if (delta === 0) throw new ValidationError('New balance equals the current balance');
      if (await manager.getRepository(CashDrawerAdjustment).count({ where: { drawerId: drawer.id, method: input.method, status: 'pending' } })) throw new ConflictError(`A ${input.method} adjustment is already pending for this drawer`);
      const adjustmentNo = await nextSequenceNumber(manager, 'CMADJ', 'CMADJ');
      const repo = manager.getRepository(CashDrawerAdjustment);
      return repo.save(repo.create({ adjustmentNo, drawerId: drawer.id, method: input.method, balanceAtRequest: fromCents(current), newBalance: input.newBalance.toFixed(2), amount: fromCents(delta), reason: input.reason, status: 'pending', requestedByUserId: actor.id }));
    });
    return (await serializeAdjustments([saved]))[0];
  },
  /** Approval applies the requested delta (new balance minus balance at request) to the live balance. */
  async approveAdjustment(id: number, actor: Actor) {
    await AppDataSource.transaction(async (manager) => {
      const adj = await lockRow(manager, CashDrawerAdjustment, id, 'Drawer adjustment');
      if (adj.status !== 'pending') throw new ConflictError(`Adjustment is already ${adj.status}`);
      assertDifferentApprover(adj.requestedByUserId, actor);
      const drawer = await lockDrawer(manager, adj.drawerId);
      assertActive(drawer);
      await postLedger(manager, drawer, { method: adj.method, deltaCents: toCents(adj.amount), sourceType: 'adjustment', sourceId: adj.id, referenceNo: adj.adjustmentNo, narration: `Adjustment: ${adj.reason}`, userId: actor.id });
      await manager.getRepository(CashDrawerAdjustment).update(id, { status: 'approved', decidedByUserId: actor.id, decidedAt: new Date() });
    });
    return (await serializeAdjustments([await findAdjustment(id)]))[0];
  },
  async rejectAdjustment(id: number, note: string | null | undefined, actor: Actor) {
    await AppDataSource.transaction(async (manager) => {
      const adj = await lockRow(manager, CashDrawerAdjustment, id, 'Drawer adjustment');
      if (adj.status !== 'pending') throw new ConflictError(`Adjustment is already ${adj.status}`);
      assertDifferentApprover(adj.requestedByUserId, actor);
      await manager.getRepository(CashDrawerAdjustment).update(id, { status: 'rejected', decidedByUserId: actor.id, decidedAt: new Date(), decisionNote: note || null });
    });
    return (await serializeAdjustments([await findAdjustment(id)]))[0];
  },

  // ---- Transfers ----
  async listTransfers(query: ListQuery) {
    const qb = AppDataSource.getRepository(CashDrawerTransfer).createQueryBuilder('t').orderBy('t.createdAt', 'DESC').addOrderBy('t.id', 'DESC').take(500);
    if (query.drawerId) qb.andWhere('(t.fromDrawerId = :drawerId OR t.toDrawerId = :drawerId)', { drawerId: query.drawerId });
    if (query.status) qb.andWhere('t.status = :status', { status: query.status });
    if (query.search) qb.andWhere('(t.transferNo LIKE :s OR t.notes LIKE :s)', { s: `%${query.search}%` });
    applyDateRange(qb, 't', query);
    return serializeTransfers(await qb.getMany());
  },
  async createTransfer(input: TransferInput, actor: Actor) {
    const saved = await AppDataSource.transaction(async (manager) => {
      // Lock both drawers in id order to avoid deadlocks between opposite transfers.
      const [firstId, secondId] = [input.fromDrawerId, input.toDrawerId].sort((a, b) => a - b);
      const first = await lockDrawer(manager, firstId);
      const second = await lockDrawer(manager, secondId);
      const from = first.id === input.fromDrawerId ? first : second;
      const to = first.id === input.toDrawerId ? first : second;
      assertActive(from); assertActive(to);
      assertCustody(from, actor, 'send funds from it');
      const transferNo = await nextSequenceNumber(manager, 'CMTRF', 'CMTRF');
      const repo = manager.getRepository(CashDrawerTransfer);
      const transfer = await repo.save(repo.create({ transferNo, fromDrawerId: from.id, toDrawerId: to.id, method: input.method, amount: input.amount.toFixed(2), notes: input.notes || null, status: 'sent', sentByUserId: actor.id }));
      await postLedger(manager, from, { method: input.method, deltaCents: -toCents(input.amount), sourceType: 'transfer_out', sourceId: transfer.id, referenceNo: transferNo, narration: `Transfer to ${to.code}`, userId: actor.id });
      return transfer;
    });
    return (await serializeTransfers([saved]))[0];
  },
  async receiveTransfer(id: number, actor: Actor) {
    await AppDataSource.transaction(async (manager) => {
      const transfer = await lockRow(manager, CashDrawerTransfer, id, 'Fund transfer');
      if (transfer.status !== 'sent') throw new ConflictError(`Transfer is already ${transfer.status}`);
      const to = await lockDrawer(manager, transfer.toDrawerId);
      assertActive(to);
      assertCustody(to, actor, 'acknowledge receipt');
      const fromLabel = (await drawerLabels([transfer.fromDrawerId])).get(transfer.fromDrawerId)?.code ?? 'drawer';
      await postLedger(manager, to, { method: transfer.method, deltaCents: toCents(transfer.amount), sourceType: 'transfer_in', sourceId: transfer.id, referenceNo: transfer.transferNo, narration: `Transfer from ${fromLabel}`, userId: actor.id });
      await manager.getRepository(CashDrawerTransfer).update(id, { status: 'received', receivedByUserId: actor.id, receivedAt: new Date() });
    });
    return (await serializeTransfers([await findTransfer(id)]))[0];
  },
  async cancelTransfer(id: number, reason: string, actor: Actor) {
    await AppDataSource.transaction(async (manager) => {
      const transfer = await lockRow(manager, CashDrawerTransfer, id, 'Fund transfer');
      if (transfer.status !== 'sent') throw new ConflictError(`Transfer is already ${transfer.status}`);
      if (transfer.sentByUserId !== actor.id && !actor.canApprove) throw new ForbiddenError('Only the sender or an approver can recall a transfer');
      const from = await lockDrawer(manager, transfer.fromDrawerId);
      await postLedger(manager, from, { method: transfer.method, deltaCents: toCents(transfer.amount), sourceType: 'transfer_reversal', sourceId: transfer.id, referenceNo: transfer.transferNo, narration: `Transfer recalled: ${reason}`, userId: actor.id });
      await manager.getRepository(CashDrawerTransfer).update(id, { status: 'cancelled', cancelledByUserId: actor.id, cancelledAt: new Date(), cancelReason: reason });
    });
    return (await serializeTransfers([await findTransfer(id)]))[0];
  },

  // ---- Reports ----
  async drawerLedger(query: LedgerQuery) {
    const drawer = await drawerRepo().findOneBy({ id: query.drawerId });
    if (!drawer) throw new NotFoundError('Cash drawer not found');
    const repo = AppDataSource.getRepository(CashDrawerLedgerEntry);
    const openingRows: Array<{ method: string; total: string | null }> = await repo.createQueryBuilder('e').select('e.method', 'method').addSelect('SUM(e.amount)', 'total')
      .where('e.drawerId = :id', { id: drawer.id }).andWhere('e.createdAt < :from', { from: dayStart(query.from) }).groupBy('e.method').getRawMany();
    const running: Record<string, number> = { cash: 0, cheque: 0, card: 0, slip: 0 };
    for (const row of openingRows) running[row.method] = toCents(row.total);
    const opening = Object.fromEntries(CASH_METHODS.map((m) => [m, running[m] / 100]));
    const entries = await repo.createQueryBuilder('e').where('e.drawerId = :id', { id: drawer.id }).andWhere('e.createdAt >= :from', { from: dayStart(query.from) })
      .andWhere('e.createdAt < :to', { to: nextDay(query.to) }).orderBy('e.createdAt', 'ASC').addOrderBy('e.id', 'ASC').take(5000).getMany();
    const names = await userNames(entries.map((e) => e.createdByUserId));
    const totals = { in: 0, out: 0 };
    const rows = entries.map((e) => {
      const cents = toCents(e.amount);
      running[e.method] += cents;
      if (cents >= 0) totals.in += cents; else totals.out -= cents;
      return { id: e.id, createdAt: e.createdAt, method: e.method, amount: cents / 100, sourceType: e.sourceType, sourceId: e.sourceId, referenceNo: e.referenceNo, narration: e.narration, createdByName: e.createdByUserId ? names.get(e.createdByUserId) ?? null : null, running: Object.fromEntries(CASH_METHODS.map((m) => [m, running[m] / 100])) };
    });
    return { drawer: (await serializeDrawers([drawer]))[0], from: query.from, to: query.to, opening, entries: rows, totalIn: totals.in / 100, totalOut: totals.out / 100, closing: Object.fromEntries(CASH_METHODS.map((m) => [m, running[m] / 100])) };
  },
  async openItems() {
    const [adjustments, cancellations, transfers, vouchers] = await Promise.all([
      AppDataSource.getRepository(CashDrawerAdjustment).find({ where: { status: 'pending' }, order: { createdAt: 'ASC' }, take: 500 }),
      AppDataSource.getRepository(CashDrawerTransaction).find({ where: { status: 'cancel_requested' }, order: { createdAt: 'ASC' }, take: 500 }),
      AppDataSource.getRepository(CashDrawerTransfer).find({ where: { status: 'sent' }, order: { createdAt: 'ASC' }, take: 500 }),
      pettyCashService.list({ status: 'open' }),
    ]);
    return { adjustments: await serializeAdjustments(adjustments), cashOutCancellations: await serializeTxns(cancellations), transfersInTransit: await serializeTransfers(transfers), pettyCash: vouchers };
  },
  async summary(range: ReportRange) {
    const qb = AppDataSource.getRepository(CashDrawerTransaction).createQueryBuilder('t').select('t.txnType', 'txnType').addSelect('t.category', 'category').addSelect('COUNT(*)', 'count').addSelect('SUM(t.amount)', 'total')
      .where("t.status <> 'cancelled'").groupBy('t.txnType').addGroupBy('t.category').orderBy('t.txnType').addOrderBy('t.category');
    applyDateRange(qb, 't', range);
    const rows: Array<{ txnType: string; category: string; count: string; total: string }> = await qb.getRawMany();
    return rows.map((r) => ({ txnType: r.txnType, category: r.category, count: Number(r.count), total: num(r.total) ?? 0 }));
  },
};
