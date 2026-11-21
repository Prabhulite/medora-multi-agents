import { In, type EntityManager } from 'typeorm';
import { AppDataSource } from '../../config/data-source.js';
import { OpticalExamination } from '../../database/entities/OpticalExamination.js';
import { OpticalOrder, type OpticalOrderStatus } from '../../database/entities/OpticalOrder.js';
import { OpticalOrderAllocation } from '../../database/entities/OpticalOrderAllocation.js';
import { OpticalOrderLine } from '../../database/entities/OpticalOrderLine.js';
import { OpticalPayment } from '../../database/entities/OpticalPayment.js';
import { OpticalProduct } from '../../database/entities/OpticalProduct.js';
import { OpticalRepair, type OpticalRepairStatus } from '../../database/entities/OpticalRepair.js';
import { OpticalStockBatch } from '../../database/entities/OpticalStockBatch.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import { nextSequenceNumber } from '../patients/services/number-sequence.service.js';
import { PATIENT_SEARCH_SQL, assertPatient, cents, fromCents, likeTerm, num, nullable, patientMap, todayLocal, userMap } from './optician.helpers.js';
import type { CancelInput, OrderInput, OrderListQuery, PaymentInput, RepairInput, RepairListQuery, RepairUpdate } from './optician.validators.js';

const m = () => AppDataSource.manager;
const ORDER_FLOW: Record<OpticalOrderStatus, OpticalOrderStatus[]> = { ordered: ['in_lab', 'ready', 'delivered'], in_lab: ['ready'], ready: ['delivered'], delivered: [], cancelled: [] };
const REPAIR_FLOW: Record<OpticalRepairStatus, OpticalRepairStatus[]> = { received: ['in_repair', 'ready'], in_repair: ['ready'], ready: ['delivered'], delivered: [], cancelled: [] };
const PENDING_ORDER = ['ordered', 'in_lab', 'ready'];
const PENDING_REPAIR = ['received', 'in_repair', 'ready'];

async function addPayment(manager: EntityManager, target: { orderId?: number; repairId?: number }, kind: 'payment' | 'refund', amountCents: number, input: Pick<PaymentInput, 'method' | 'reference'>, userId: number) {
  const repo = manager.getRepository(OpticalPayment);
  return repo.save(repo.create({
    receiptNumber: await nextSequenceNumber(manager, 'OPTICIAN_PAYMENT', kind === 'refund' ? 'OPF' : 'OPY'),
    orderId: target.orderId ?? null, repairId: target.repairId ?? null, kind, amount: fromCents(amountCents), method: input.method, reference: nullable(input.reference), receivedByUserId: userId,
  }));
}
const serializePayment = (p: OpticalPayment) => ({ ...p, amount: Number(p.amount) });

function orderSummary(o: OpticalOrder) {
  return { ...o, subtotal: Number(o.subtotal), discountTotal: Number(o.discountTotal), netTotal: Number(o.netTotal), amountPaid: Number(o.amountPaid), amountRefunded: Number(o.amountRefunded), balance: o.status === 'cancelled' ? 0 : Number(fromCents(cents(o.netTotal) - cents(o.amountPaid))) };
}
function repairSummary(r: OpticalRepair) {
  const due = r.charges ?? r.estimate;
  return { ...r, estimate: Number(r.estimate), charges: num(r.charges), amountPaid: Number(r.amountPaid), amountRefunded: Number(r.amountRefunded), balance: r.status === 'cancelled' ? 0 : Number(fromCents(cents(due) - cents(r.amountPaid))) };
}

async function lockOrder(manager: EntityManager, id: number) {
  const order = await manager.getRepository(OpticalOrder).createQueryBuilder('o').setLock('pessimistic_write').where('o.id = :id', { id }).getOne();
  if (!order) throw new NotFoundError('Optical order not found');
  return order;
}
async function lockRepair(manager: EntityManager, id: number) {
  const repair = await manager.getRepository(OpticalRepair).createQueryBuilder('r').setLock('pessimistic_write').where('r.id = :id', { id }).getOne();
  if (!repair) throw new NotFoundError('Repair job not found');
  return repair;
}

async function orderDetail(manager: EntityManager, id: number) {
  const order = await manager.getRepository(OpticalOrder).findOneBy({ id });
  if (!order) throw new NotFoundError('Optical order not found');
  const lines = await manager.getRepository(OpticalOrderLine).find({ where: { orderId: id }, order: { id: 'ASC' } });
  const products = await manager.getRepository(OpticalProduct).findBy({ id: In(lines.map((l) => l.productId).concat(0)) });
  const pmap = new Map(products.map((p) => [p.id, p]));
  const allocations = await manager.getRepository(OpticalOrderAllocation).findBy({ orderLineId: In(lines.map((l) => l.id).concat(0)) });
  const batches = await manager.getRepository(OpticalStockBatch).findBy({ id: In(allocations.map((a) => a.batchId).concat(0)) });
  const bmap = new Map(batches.map((b) => [b.id, b.batchNumber]));
  const payments = await manager.getRepository(OpticalPayment).find({ where: { orderId: id }, order: { paidAt: 'ASC', id: 'ASC' } });
  const patients = await patientMap(manager, [order.patientId]);
  const users = await userMap(manager, [order.createdByUserId, order.cancelledByUserId, ...payments.map((p) => p.receivedByUserId)]);
  let examination = null;
  if (order.examinationId) {
    const e = await manager.getRepository(OpticalExamination).findOneBy({ id: order.examinationId });
    if (e) examination = { ...e, reSph: num(e.reSph), reCyl: num(e.reCyl), reAdd: num(e.reAdd), leSph: num(e.leSph), leCyl: num(e.leCyl), leAdd: num(e.leAdd), pdDistance: num(e.pdDistance), pdNear: num(e.pdNear) };
  }
  return {
    ...orderSummary(order),
    patient: patients.get(order.patientId) ?? null, examination,
    createdByName: order.createdByUserId ? users.get(order.createdByUserId) ?? null : null,
    cancelledByName: order.cancelledByUserId ? users.get(order.cancelledByUserId) ?? null : null,
    lines: lines.map((l) => ({
      ...l, unitPrice: Number(l.unitPrice), discount: Number(l.discount), lineTotal: Number(l.lineTotal),
      productCode: pmap.get(l.productId)?.code ?? null, productName: pmap.get(l.productId)?.name ?? null, productType: pmap.get(l.productId)?.productType ?? null,
      allocations: allocations.filter((a) => a.orderLineId === l.id).map((a) => ({ batchId: a.batchId, batchNumber: bmap.get(a.batchId) ?? null, quantity: a.quantity, returned: a.returned })),
    })),
    payments: payments.map((p) => ({ ...serializePayment(p), receivedByName: p.receivedByUserId ? users.get(p.receivedByUserId) ?? null : null })),
  };
}

async function repairDetail(manager: EntityManager, id: number) {
  const repair = await manager.getRepository(OpticalRepair).findOneBy({ id });
  if (!repair) throw new NotFoundError('Repair job not found');
  const payments = await manager.getRepository(OpticalPayment).find({ where: { repairId: id }, order: { paidAt: 'ASC', id: 'ASC' } });
  const patients = await patientMap(manager, [repair.patientId]);
  const users = await userMap(manager, [repair.createdByUserId, repair.cancelledByUserId, ...payments.map((p) => p.receivedByUserId)]);
  return {
    ...repairSummary(repair), patient: repair.patientId ? patients.get(repair.patientId) ?? null : null,
    createdByName: repair.createdByUserId ? users.get(repair.createdByUserId) ?? null : null,
    cancelledByName: repair.cancelledByUserId ? users.get(repair.cancelledByUserId) ?? null : null,
    payments: payments.map((p) => ({ ...serializePayment(p), receivedByName: p.receivedByUserId ? users.get(p.receivedByUserId) ?? null : null })),
  };
}

/** Decrement stock for one order line under row locks; never lets a batch go negative. */
async function allocate(manager: EntityManager, product: OpticalProduct, lineId: number, quantity: number, batchId: number | null | undefined) {
  const batchRepo = manager.getRepository(OpticalStockBatch);
  const allocRepo = manager.getRepository(OpticalOrderAllocation);
  if (batchId) {
    const batch = await batchRepo.createQueryBuilder('b').setLock('pessimistic_write').where('b.id = :batchId', { batchId }).getOne();
    if (!batch || batch.productId !== product.id) throw new ValidationError(`Batch ${batchId} does not belong to product ${product.code}`);
    if (batch.quantityOnHand < quantity) throw new ConflictError(`Insufficient stock in batch ${batch.batchNumber} for ${product.code}: available ${batch.quantityOnHand}, requested ${quantity}`);
    batch.quantityOnHand -= quantity;
    await batchRepo.save(batch);
    await allocRepo.save(allocRepo.create({ orderLineId: lineId, batchId: batch.id, quantity, returned: false }));
    return;
  }
  const batches = await batchRepo.createQueryBuilder('b').setLock('pessimistic_write')
    .where('b.productId = :productId', { productId: product.id }).andWhere('b.quantityOnHand > 0').orderBy('b.id', 'ASC').getMany();
  // FEFO: earliest expiry first (no-expiry batches last), then oldest receipt.
  batches.sort((a, b) => (a.expiryDate ?? '9999-12-31').localeCompare(b.expiryDate ?? '9999-12-31') || a.receivedOn.localeCompare(b.receivedOn) || a.id - b.id);
  const available = batches.reduce((s, b) => s + b.quantityOnHand, 0);
  if (available < quantity) throw new ConflictError(`Insufficient stock for ${product.code}: available ${available}, requested ${quantity}`);
  let remaining = quantity;
  for (const batch of batches) {
    if (remaining === 0) break;
    const take = Math.min(remaining, batch.quantityOnHand);
    batch.quantityOnHand -= take; remaining -= take;
    await batchRepo.save(batch);
    await allocRepo.save(allocRepo.create({ orderLineId: lineId, batchId: batch.id, quantity: take, returned: false }));
  }
}

export const opticianSalesService = {
  // ---------- Orders / sales ----------
  async listOrders(q: OrderListQuery) {
    const qb = m().getRepository(OpticalOrder).createQueryBuilder('o').orderBy('o.orderDate', 'DESC').addOrderBy('o.id', 'DESC').take(500);
    if (q.status === 'pending') qb.andWhere('o.status IN (:...pending)', { pending: PENDING_ORDER });
    else if (q.status) qb.andWhere('o.status = :status', { status: q.status });
    if (q.patientId) qb.andWhere('o.patientId = :patientId', { patientId: q.patientId });
    if (q.from) qb.andWhere('o.orderDate >= :from', { from: q.from });
    if (q.to) qb.andWhere('o.orderDate <= :to', { to: q.to });
    if (q.search) qb.andWhere(`(o.orderNumber LIKE :search OR o.patientId IN (${PATIENT_SEARCH_SQL}))`, { search: likeTerm(q.search) });
    const rows = await qb.getMany();
    const patients = await patientMap(m(), rows.map((r) => r.patientId));
    return rows.map((o) => ({ ...orderSummary(o), patient: patients.get(o.patientId) ?? null }));
  },
  getOrder: (id: number) => orderDetail(m(), id),
  async createOrder(input: OrderInput, userId: number) {
    const orderDate = input.orderDate ?? todayLocal();
    if (orderDate > todayLocal()) throw new ValidationError('Order date cannot be in the future');
    if (input.expectedOn && input.expectedOn < orderDate) throw new ValidationError('Expected date cannot precede the order date');
    const id = await AppDataSource.transaction(async (manager) => {
      await assertPatient(manager, input.patientId);
      if (input.examinationId) {
        const exam = await manager.getRepository(OpticalExamination).findOneBy({ id: input.examinationId });
        if (!exam) throw new ValidationError('Examination not found', { field: 'examinationId' });
        if (exam.patientId !== input.patientId) throw new ValidationError('The prescription belongs to a different patient', { field: 'examinationId' });
      }
      // Lock product rows in id order: serialises concurrent sales of the same product and avoids deadlocks.
      const productIds = [...new Set(input.lines.map((l) => l.productId))].sort((a, b) => a - b);
      const products = await manager.getRepository(OpticalProduct).createQueryBuilder('p').setLock('pessimistic_write').where('p.id IN (:...ids)', { ids: productIds }).orderBy('p.id', 'ASC').getMany();
      if (products.length !== productIds.length) throw new ValidationError('One or more products were not found');
      const pmap = new Map(products.map((p) => [p.id, p]));
      const priced = input.lines.map((l) => {
        const product = pmap.get(l.productId)!;
        if (!product.isActive) throw new ValidationError(`Product ${product.code} is inactive`);
        const unit = l.unitPrice === undefined ? cents(product.retailPrice) : cents(l.unitPrice);
        const gross = unit * l.quantity; const discount = cents(l.discount);
        if (discount > gross) throw new ValidationError(`Discount exceeds the line value for ${product.code}`);
        return { line: l, product, unit, gross, discount, net: gross - discount };
      });
      const subtotal = priced.reduce((s, p) => s + p.gross, 0); const discountTotal = priced.reduce((s, p) => s + p.discount, 0); const net = subtotal - discountTotal;
      const advance = input.advance ? cents(input.advance.amount) : 0;
      if (advance > net) throw new ConflictError('Advance payment exceeds the order total');
      const orderRepo = manager.getRepository(OpticalOrder);
      const order = await orderRepo.save(orderRepo.create({
        orderNumber: await nextSequenceNumber(manager, 'OPTICIAN_ORDER', 'OPO'), patientId: input.patientId, examinationId: input.examinationId ?? null, orderDate, status: 'ordered',
        lensDetails: nullable(input.lensDetails), labName: nullable(input.labName), expectedOn: input.expectedOn ?? null, jobNotes: nullable(input.jobNotes),
        subtotal: fromCents(subtotal), discountTotal: fromCents(discountTotal), netTotal: fromCents(net), amountPaid: fromCents(advance), amountRefunded: '0.00', createdByUserId: userId,
      }));
      const lineRepo = manager.getRepository(OpticalOrderLine);
      for (const p of priced) {
        const line = await lineRepo.save(lineRepo.create({ orderId: order.id, productId: p.product.id, quantity: p.line.quantity, unitPrice: fromCents(p.unit), discount: fromCents(p.discount), lineTotal: fromCents(p.net), description: nullable(p.line.description) }));
        await allocate(manager, p.product, line.id, p.line.quantity, p.line.batchId);
      }
      if (input.advance && advance > 0) await addPayment(manager, { orderId: order.id }, 'payment', advance, input.advance, userId);
      return order.id;
    });
    return orderDetail(m(), id);
  },
  async setOrderStatus(id: number, status: 'in_lab' | 'ready' | 'delivered') {
    await AppDataSource.transaction(async (manager) => {
      const order = await lockOrder(manager, id);
      if (!ORDER_FLOW[order.status].includes(status)) throw new ConflictError(`Cannot move an order from ${order.status} to ${status}`);
      if (status === 'delivered' && cents(order.amountPaid) < cents(order.netTotal)) throw new ConflictError('Collect the outstanding balance before delivery');
      const now = new Date();
      order.status = status;
      if (status === 'in_lab') order.inLabAt = now;
      if (status === 'ready') order.readyAt = now;
      if (status === 'delivered') { order.deliveredAt = now; order.readyAt ??= now; }
      await manager.getRepository(OpticalOrder).save(order);
    });
    return orderDetail(m(), id);
  },
  async cancelOrder(id: number, input: CancelInput, userId: number) {
    await AppDataSource.transaction(async (manager) => {
      const order = await lockOrder(manager, id);
      if (order.status === 'delivered' || order.status === 'cancelled') throw new ConflictError(`A ${order.status} order cannot be cancelled`);
      const lines = await manager.getRepository(OpticalOrderLine).findBy({ orderId: id });
      const allocRepo = manager.getRepository(OpticalOrderAllocation);
      const allocations = (await allocRepo.findBy({ orderLineId: In(lines.map((l) => l.id).concat(0)), returned: false })).sort((a, b) => a.batchId - b.batchId);
      const batchRepo = manager.getRepository(OpticalStockBatch);
      for (const a of allocations) {
        const batch = await batchRepo.createQueryBuilder('b').setLock('pessimistic_write').where('b.id = :id', { id: a.batchId }).getOne();
        if (!batch) throw new ConflictError('Stock batch missing for allocation');
        batch.quantityOnHand += a.quantity;
        await batchRepo.save(batch);
        a.returned = true;
        await allocRepo.save(a);
      }
      const refundable = cents(order.amountPaid) - cents(order.amountRefunded);
      if (refundable > 0) {
        await addPayment(manager, { orderId: id }, 'refund', refundable, { method: input.refundMethod, reference: `Cancellation of ${order.orderNumber}` }, userId);
        order.amountRefunded = order.amountPaid;
      }
      order.status = 'cancelled'; order.cancelReason = input.reason; order.cancelledByUserId = userId; order.cancelledAt = new Date();
      await manager.getRepository(OpticalOrder).save(order);
    });
    return orderDetail(m(), id);
  },
  async payOrder(id: number, input: PaymentInput, userId: number) {
    await AppDataSource.transaction(async (manager) => {
      const order = await lockOrder(manager, id);
      if (order.status === 'cancelled') throw new ConflictError('Cannot take payment on a cancelled order');
      const balance = cents(order.netTotal) - cents(order.amountPaid);
      const amount = cents(input.amount);
      if (amount > balance) throw new ConflictError(`Payment exceeds the outstanding balance of ${fromCents(balance)}`);
      await addPayment(manager, { orderId: id }, 'payment', amount, input, userId);
      order.amountPaid = fromCents(cents(order.amountPaid) + amount);
      await manager.getRepository(OpticalOrder).save(order);
    });
    return orderDetail(m(), id);
  },

  // ---------- Repairs ----------
  async listRepairs(q: RepairListQuery) {
    const qb = m().getRepository(OpticalRepair).createQueryBuilder('r').orderBy('r.receivedOn', 'DESC').addOrderBy('r.id', 'DESC').take(500);
    if (q.status === 'pending') qb.andWhere('r.status IN (:...pending)', { pending: PENDING_REPAIR });
    else if (q.status) qb.andWhere('r.status = :status', { status: q.status });
    if (q.from) qb.andWhere('r.receivedOn >= :from', { from: q.from });
    if (q.to) qb.andWhere('r.receivedOn <= :to', { to: q.to });
    if (q.search) qb.andWhere('(r.repairNumber LIKE :search OR r.customerName LIKE :search OR r.customerPhone LIKE :search OR r.itemDescription LIKE :search)', { search: likeTerm(q.search) });
    return (await qb.getMany()).map(repairSummary);
  },
  getRepair: (id: number) => repairDetail(m(), id),
  async createRepair(input: RepairInput, userId: number) {
    const receivedOn = input.receivedOn ?? todayLocal();
    if (receivedOn > todayLocal()) throw new ValidationError('Received date cannot be in the future');
    if (input.expectedOn && input.expectedOn < receivedOn) throw new ValidationError('Expected date cannot precede the received date');
    const id = await AppDataSource.transaction(async (manager) => {
      let customerName = input.customerName ?? null;
      if (input.patientId) {
        await assertPatient(manager, input.patientId);
        customerName ??= (await patientMap(manager, [input.patientId])).get(input.patientId)?.name ?? null;
      }
      if (!customerName) throw new ValidationError('Customer name is required', { field: 'customerName' });
      const advance = input.advance ? cents(input.advance.amount) : 0;
      if (advance > cents(input.estimate)) throw new ConflictError('Advance payment exceeds the repair estimate');
      const repo = manager.getRepository(OpticalRepair);
      const repair = await repo.save(repo.create({
        repairNumber: await nextSequenceNumber(manager, 'OPTICIAN_REPAIR', 'ORP'), patientId: input.patientId ?? null, customerName, customerPhone: nullable(input.customerPhone),
        itemDescription: input.itemDescription, problem: input.problem, receivedOn, expectedOn: input.expectedOn ?? null, estimate: input.estimate.toFixed(2), charges: null,
        amountPaid: fromCents(advance), amountRefunded: '0.00', status: 'received', notes: nullable(input.notes), createdByUserId: userId,
      }));
      if (input.advance && advance > 0) await addPayment(manager, { repairId: repair.id }, 'payment', advance, input.advance, userId);
      return repair.id;
    });
    return repairDetail(m(), id);
  },
  async updateRepair(id: number, input: RepairUpdate) {
    await AppDataSource.transaction(async (manager) => {
      const repair = await lockRepair(manager, id);
      if (repair.status === 'delivered' || repair.status === 'cancelled') throw new ConflictError(`A ${repair.status} repair cannot be changed`);
      if (input.customerPhone !== undefined) repair.customerPhone = nullable(input.customerPhone);
      if (input.itemDescription !== undefined) repair.itemDescription = input.itemDescription;
      if (input.problem !== undefined) repair.problem = input.problem;
      if (input.expectedOn !== undefined) {
        if (input.expectedOn && input.expectedOn < repair.receivedOn) throw new ValidationError('Expected date cannot precede the received date');
        repair.expectedOn = input.expectedOn ?? null;
      }
      if (input.estimate !== undefined) repair.estimate = input.estimate.toFixed(2);
      if (input.charges !== undefined) repair.charges = input.charges == null ? null : input.charges.toFixed(2);
      if (input.workDone !== undefined) repair.workDone = nullable(input.workDone);
      if (input.notes !== undefined) repair.notes = nullable(input.notes);
      if (cents(repair.charges ?? repair.estimate) < cents(repair.amountPaid)) throw new ConflictError('Charges cannot be lower than the amount already paid');
      await manager.getRepository(OpticalRepair).save(repair);
    });
    return repairDetail(m(), id);
  },
  async setRepairStatus(id: number, status: 'in_repair' | 'ready' | 'delivered') {
    await AppDataSource.transaction(async (manager) => {
      const repair = await lockRepair(manager, id);
      if (!REPAIR_FLOW[repair.status].includes(status)) throw new ConflictError(`Cannot move a repair from ${repair.status} to ${status}`);
      const now = new Date();
      if (status === 'in_repair') repair.inRepairAt = now;
      if (status === 'ready') { repair.readyAt = now; repair.charges ??= repair.estimate; }
      if (status === 'delivered') {
        if (cents(repair.amountPaid) < cents(repair.charges ?? repair.estimate)) throw new ConflictError('Collect the outstanding repair charges before delivery');
        repair.deliveredAt = now;
      }
      repair.status = status;
      await manager.getRepository(OpticalRepair).save(repair);
    });
    return repairDetail(m(), id);
  },
  async cancelRepair(id: number, input: CancelInput, userId: number) {
    await AppDataSource.transaction(async (manager) => {
      const repair = await lockRepair(manager, id);
      if (repair.status === 'delivered' || repair.status === 'cancelled') throw new ConflictError(`A ${repair.status} repair cannot be cancelled`);
      const refundable = cents(repair.amountPaid) - cents(repair.amountRefunded);
      if (refundable > 0) {
        await addPayment(manager, { repairId: id }, 'refund', refundable, { method: input.refundMethod, reference: `Cancellation of ${repair.repairNumber}` }, userId);
        repair.amountRefunded = repair.amountPaid;
      }
      repair.status = 'cancelled'; repair.cancelReason = input.reason; repair.cancelledByUserId = userId; repair.cancelledAt = new Date();
      await manager.getRepository(OpticalRepair).save(repair);
    });
    return repairDetail(m(), id);
  },
  async payRepair(id: number, input: PaymentInput, userId: number) {
    await AppDataSource.transaction(async (manager) => {
      const repair = await lockRepair(manager, id);
      if (repair.status === 'cancelled' || repair.status === 'delivered') throw new ConflictError(`Cannot take payment on a ${repair.status} repair`);
      const balance = cents(repair.charges ?? repair.estimate) - cents(repair.amountPaid);
      const amount = cents(input.amount);
      if (amount > balance) throw new ConflictError(`Payment exceeds the outstanding balance of ${fromCents(Math.max(balance, 0))}`);
      await addPayment(manager, { repairId: id }, 'payment', amount, input, userId);
      repair.amountPaid = fromCents(cents(repair.amountPaid) + amount);
      await manager.getRepository(OpticalRepair).save(repair);
    });
    return repairDetail(m(), id);
  },

  // ---------- Pending jobs report ----------
  async pendingReport() {
    const today = todayLocal();
    const orders = await m().getRepository(OpticalOrder).find({ where: { status: In(PENDING_ORDER) }, order: { orderDate: 'ASC', id: 'ASC' }, take: 500 });
    const repairs = await m().getRepository(OpticalRepair).find({ where: { status: In(PENDING_REPAIR) }, order: { receivedOn: 'ASC', id: 'ASC' }, take: 500 });
    const patients = await patientMap(m(), orders.map((o) => o.patientId));
    return {
      orders: orders.map((o) => ({ ...orderSummary(o), patient: patients.get(o.patientId) ?? null, overdue: !!o.expectedOn && o.expectedOn < today })),
      repairs: repairs.map((r) => ({ ...repairSummary(r), overdue: !!r.expectedOn && r.expectedOn < today })),
    };
  },
};
