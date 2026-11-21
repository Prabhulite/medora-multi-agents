import { In } from 'typeorm';
import { AppDataSource } from '../../config/data-source.js';
import { Department } from '../../database/entities/Department.js';
import { PettyCashVoucher, type PettyCashStatus } from '../../database/entities/PettyCashVoucher.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import { nextSequenceNumber } from '../patients/services/number-sequence.service.js';
import { type Actor, assertActive, assertCustody, assertDifferentApprover, dayStart, drawerLabels, fromCents, lockDrawer, lockRow, nextDay, num, postLedger, toCents, userNames } from './cash-management.shared.js';
import type { ListQuery, ReportRange, ReturnVoucherInput, VoucherInput } from './cash-management.validators.js';

const repo = () => AppDataSource.getRepository(PettyCashVoucher);
const OPEN_STATUSES: PettyCashStatus[] = ['requested', 'approved', 'cancel_requested'];
const CANCELLABLE: PettyCashStatus[] = ['requested', 'approved', 'paid'];

async function serialize(rows: PettyCashVoucher[]) {
  const deptIds = [...new Set(rows.map((v) => v.departmentId).filter((v): v is number => v != null))];
  const [names, drawers, departments] = await Promise.all([
    userNames(rows.flatMap((v) => [v.requestedByUserId, v.decidedByUserId, v.paidByUserId, v.returnedByUserId, v.cancelRequestedByUserId, v.cancelledByUserId])),
    drawerLabels(rows.map((v) => v.drawerId)),
    deptIds.length ? AppDataSource.getRepository(Department).find({ where: { id: In(deptIds) } }) : Promise.resolve([] as Department[]),
  ]);
  const deptMap = new Map(departments.map((d) => [d.id, d.name]));
  const name = (id: number | null) => (id ? names.get(id) ?? null : null);
  return rows.map((v) => ({
    ...v, amount: Number(v.amount), returnedAmount: Number(v.returnedAmount), netAmount: (toCents(v.amount) - toCents(v.returnedAmount)) / 100,
    departmentName: v.departmentId ? deptMap.get(v.departmentId) ?? null : null, drawerCode: v.drawerId ? drawers.get(v.drawerId)?.code ?? null : null, drawerName: v.drawerId ? drawers.get(v.drawerId)?.name ?? null : null,
    requestedByName: name(v.requestedByUserId), decidedByName: name(v.decidedByUserId), paidByName: name(v.paidByUserId), returnedByName: name(v.returnedByUserId), cancelRequestedByName: name(v.cancelRequestedByUserId), cancelledByName: name(v.cancelledByUserId),
  }));
}

async function find(id: number) { const v = await repo().findOneBy({ id }); if (!v) throw new NotFoundError('Petty cash voucher not found'); return v; }

export const pettyCashService = {
  async list(query: Partial<ListQuery>) {
    const qb = repo().createQueryBuilder('v').orderBy('v.createdAt', 'DESC').addOrderBy('v.id', 'DESC').take(500);
    if (query.status === 'open') qb.andWhere('v.status IN (:...open)', { open: OPEN_STATUSES });
    else if (query.status) qb.andWhere('v.status = :status', { status: query.status });
    if (query.drawerId) qb.andWhere('v.drawerId = :drawerId', { drawerId: query.drawerId });
    if (query.search) qb.andWhere('(v.voucherNo LIKE :s OR v.payeeName LIKE :s OR v.category LIKE :s OR v.purpose LIKE :s)', { s: `%${query.search}%` });
    if (query.from) qb.andWhere('v.createdAt >= :from', { from: dayStart(query.from) });
    if (query.to) qb.andWhere('v.createdAt < :to', { to: nextDay(query.to) });
    return serialize(await qb.getMany());
  },
  async get(id: number) { return (await serialize([await find(id)]))[0]; },
  async create(input: VoucherInput, actor: Actor) {
    if (input.departmentId && !(await AppDataSource.getRepository(Department).findOneBy({ id: input.departmentId }))) throw new ValidationError('Department not found');
    const id = await AppDataSource.transaction(async (manager) => {
      const voucherNo = await nextSequenceNumber(manager, 'CMPCV', 'CMPCV');
      const r = manager.getRepository(PettyCashVoucher);
      const saved = await r.save(r.create({ voucherNo, payeeName: input.payeeName, payeePhone: input.payeePhone || null, departmentId: input.departmentId ?? null, category: input.category, purpose: input.purpose, amount: input.amount.toFixed(2), status: 'requested', returnedAmount: '0.00', requestedByUserId: actor.id }));
      return saved.id;
    });
    return this.get(id);
  },
  async decide(id: number, approve: boolean, note: string | null | undefined, actor: Actor) {
    await AppDataSource.transaction(async (manager) => {
      const v = await lockRow(manager, PettyCashVoucher, id, 'Petty cash voucher');
      if (v.status !== 'requested') throw new ConflictError(`Voucher is ${v.status.replace('_', ' ')}, not awaiting approval`);
      assertDifferentApprover(v.requestedByUserId, actor);
      await manager.getRepository(PettyCashVoucher).update(id, { status: approve ? 'approved' : 'rejected', decidedByUserId: actor.id, decidedAt: new Date(), decisionNote: note || null });
    });
    return this.get(id);
  },
  async pay(id: number, drawerId: number, actor: Actor) {
    await AppDataSource.transaction(async (manager) => {
      const v = await lockRow(manager, PettyCashVoucher, id, 'Petty cash voucher');
      if (v.status !== 'approved') throw new ConflictError(v.status === 'paid' ? 'Voucher has already been paid' : 'Only approved vouchers can be paid');
      const drawer = await lockDrawer(manager, drawerId);
      assertActive(drawer);
      assertCustody(drawer, actor, 'pay petty cash from it');
      await postLedger(manager, drawer, { method: 'cash', deltaCents: -toCents(v.amount), sourceType: 'petty_cash_payment', sourceId: v.id, referenceNo: v.voucherNo, narration: `Petty cash to ${v.payeeName}: ${v.category}`, userId: actor.id });
      await manager.getRepository(PettyCashVoucher).update(id, { status: 'paid', drawerId: drawer.id, paidByUserId: actor.id, paidAt: new Date() });
    });
    return this.get(id);
  },
  async returnCash(id: number, input: ReturnVoucherInput, actor: Actor) {
    await AppDataSource.transaction(async (manager) => {
      const v = await lockRow(manager, PettyCashVoucher, id, 'Petty cash voucher');
      if (v.status !== 'paid' || !v.drawerId) throw new ConflictError('Only paid vouchers can receive returned cash');
      const outstanding = toCents(v.amount) - toCents(v.returnedAmount);
      if (toCents(input.amount) > outstanding) throw new ValidationError(`Return cannot exceed the unreturned amount of ${fromCents(outstanding)}`);
      const drawer = await lockDrawer(manager, v.drawerId);
      assertActive(drawer);
      assertCustody(drawer, actor, 'accept returned petty cash');
      await postLedger(manager, drawer, { method: 'cash', deltaCents: toCents(input.amount), sourceType: 'petty_cash_return', sourceId: v.id, referenceNo: v.voucherNo, narration: `Unused petty cash returned by ${v.payeeName}`, userId: actor.id });
      await manager.getRepository(PettyCashVoucher).update(id, { returnedAmount: fromCents(toCents(v.returnedAmount) + toCents(input.amount)), returnedByUserId: actor.id, returnedAt: new Date(), returnNote: input.note || null });
    });
    return this.get(id);
  },
  async requestCancel(id: number, reason: string, actor: Actor) {
    await AppDataSource.transaction(async (manager) => {
      const v = await lockRow(manager, PettyCashVoucher, id, 'Petty cash voucher');
      if (!CANCELLABLE.includes(v.status)) throw new ConflictError(`A ${v.status.replace('_', ' ')} voucher cannot be cancelled`);
      await manager.getRepository(PettyCashVoucher).update(id, { status: 'cancel_requested', cancelFromStatus: v.status, cancelReason: reason, cancelRequestedByUserId: actor.id, cancelRequestedAt: new Date(), cancelRejectionNote: null });
    });
    return this.get(id);
  },
  /** Approving cancellation of a paid voucher returns the unreturned cash to the paying drawer as a reversal entry. */
  async decideCancel(id: number, approve: boolean, note: string | null | undefined, actor: Actor) {
    await AppDataSource.transaction(async (manager) => {
      const v = await lockRow(manager, PettyCashVoucher, id, 'Petty cash voucher');
      if (v.status !== 'cancel_requested' || !v.cancelFromStatus) throw new ConflictError('No cancellation is pending for this voucher');
      assertDifferentApprover(v.cancelRequestedByUserId, actor);
      if (!approve) {
        await manager.getRepository(PettyCashVoucher).update(id, { status: v.cancelFromStatus, cancelFromStatus: null, cancelRejectionNote: note || 'Cancellation rejected' });
        return;
      }
      if (v.cancelFromStatus === 'paid' && v.drawerId) {
        const outstanding = toCents(v.amount) - toCents(v.returnedAmount);
        if (outstanding > 0) {
          const drawer = await lockDrawer(manager, v.drawerId);
          await postLedger(manager, drawer, { method: 'cash', deltaCents: outstanding, sourceType: 'petty_cash_cancel', sourceId: v.id, referenceNo: v.voucherNo, narration: `Petty cash voucher cancelled: ${v.cancelReason ?? ''}`, userId: actor.id });
        }
      }
      await manager.getRepository(PettyCashVoucher).update(id, { status: 'cancelled', cancelledByUserId: actor.id, cancelledAt: new Date() });
    });
    return this.get(id);
  },
  async byCategory(range: ReportRange) {
    const qb = repo().createQueryBuilder('v').select('v.category', 'category').addSelect('COUNT(*)', 'vouchers')
      .addSelect("SUM(CASE WHEN v.status IN ('requested','approved') THEN v.amount ELSE 0 END)", 'pending')
      .addSelect("SUM(CASE WHEN v.paidAt IS NOT NULL AND v.status <> 'cancelled' THEN v.amount ELSE 0 END)", 'paid')
      .addSelect("SUM(CASE WHEN v.paidAt IS NOT NULL AND v.status <> 'cancelled' THEN v.returnedAmount ELSE 0 END)", 'returned')
      .groupBy('v.category').orderBy('v.category', 'ASC');
    if (range.from) qb.andWhere('v.createdAt >= :from', { from: dayStart(range.from) });
    if (range.to) qb.andWhere('v.createdAt < :to', { to: nextDay(range.to) });
    const rows: Array<{ category: string; vouchers: string; pending: string | null; paid: string | null; returned: string | null }> = await qb.getRawMany();
    return rows.map((r) => { const paid = num(r.paid) ?? 0; const returned = num(r.returned) ?? 0; return { category: r.category, vouchers: Number(r.vouchers), pending: num(r.pending) ?? 0, paid, returned, net: Math.round((paid - returned) * 100) / 100 }; });
  },
};
