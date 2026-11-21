import { In, type EntityManager } from 'typeorm';
import { AppDataSource } from '../../config/data-source.js';
import { OpticalExamination } from '../../database/entities/OpticalExamination.js';
import { OpticalOrder } from '../../database/entities/OpticalOrder.js';
import { OpticalProduct } from '../../database/entities/OpticalProduct.js';
import { OpticalPurchaseReceipt } from '../../database/entities/OpticalPurchaseReceipt.js';
import { OpticalStockBatch } from '../../database/entities/OpticalStockBatch.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import { nextSequenceNumber } from '../patients/services/number-sequence.service.js';
import { PATIENT_SEARCH_SQL, assertPatient, assertUser, cents, fromCents, likeTerm, num, nullable, patientMap, todayLocal, userMap } from './optician.helpers.js';
import type { ExamListQuery, ExaminationInput, ExaminationUpdate, ProductInput, ProductListQuery, ProductUpdate, ReceiptInput, ReceiptListQuery } from './optician.validators.js';

const m = () => AppDataSource.manager;
const decimalKeys = ['reSph', 'reCyl', 'reAdd', 'leSph', 'leCyl', 'leAdd', 'pdDistance', 'pdNear'] as const;
const textKeys = ['rePrism', 'reVa', 'reNearVa', 'lePrism', 'leVa', 'leNearVa', 'recommendedLensType', 'notes'] as const;

async function serializeExams(manager: EntityManager, rows: OpticalExamination[]) {
  const patients = await patientMap(manager, rows.map((r) => r.patientId));
  const users = await userMap(manager, rows.map((r) => r.examinerUserId));
  return rows.map((e) => ({
    ...e,
    reSph: num(e.reSph), reCyl: num(e.reCyl), reAdd: num(e.reAdd), leSph: num(e.leSph), leCyl: num(e.leCyl), leAdd: num(e.leAdd), pdDistance: num(e.pdDistance), pdNear: num(e.pdNear),
    patient: patients.get(e.patientId) ?? null,
    examinerName: e.examinerUserId ? users.get(e.examinerUserId) ?? null : null,
  }));
}

function applyExamFields(exam: OpticalExamination, input: ExaminationUpdate) {
  for (const key of decimalKeys) if (input[key] !== undefined) exam[key] = input[key] == null ? null : String(input[key]);
  for (const key of textKeys) if (input[key] !== undefined) exam[key] = nullable(input[key]);
  if (input.reAxis !== undefined) exam.reAxis = input.reAxis ?? null;
  if (input.leAxis !== undefined) exam.leAxis = input.leAxis ?? null;
  if (input.validUntil !== undefined) exam.validUntil = input.validUntil ?? null;
  if (input.examinedOn !== undefined) exam.examinedOn = input.examinedOn;
}

function serializeProduct(p: OpticalProduct, onHand = 0) {
  return { ...p, retailPrice: Number(p.retailPrice), onHand, belowReorder: p.isActive && onHand <= p.reorderLevel };
}

async function stockMap(manager: EntityManager, productIds?: number[]) {
  if (productIds && !productIds.length) return new Map<number, number>();
  const where = productIds ? `WHERE product_id IN (${productIds.map(() => '?').join(',')})` : '';
  const rows: Array<{ product_id: number; on_hand: string | number }> = await manager.query(`SELECT product_id, COALESCE(SUM(quantity_on_hand),0) AS on_hand FROM optical_stock_batches ${where} GROUP BY product_id`, productIds ?? []);
  return new Map(rows.map((r) => [Number(r.product_id), Number(r.on_hand)]));
}

async function receiptDetail(manager: EntityManager, receipt: OpticalPurchaseReceipt) {
  const batches = await manager.getRepository(OpticalStockBatch).find({ where: { receiptId: receipt.id }, order: { id: 'ASC' } });
  const products = await manager.getRepository(OpticalProduct).findBy({ id: In([...new Set(batches.map((b) => b.productId))].concat(0)) });
  const pmap = new Map(products.map((p) => [p.id, p]));
  const supplier = receipt.supplierId ? (await manager.query('SELECT id, code, name FROM suppliers WHERE id = ?', [receipt.supplierId]))[0] ?? null : null;
  return {
    ...receipt, totalCost: Number(receipt.totalCost), supplier,
    lines: batches.map((b) => ({ ...b, unitCost: Number(b.unitCost), productCode: pmap.get(b.productId)?.code ?? null, productName: pmap.get(b.productId)?.name ?? null, lineCost: Number(fromCents(cents(b.unitCost) * b.quantityReceived)) })),
  };
}

export const opticianService = {
  async suppliers() {
    const rows: Array<{ id: number; code: string; name: string }> = await m().query('SELECT id, code, name FROM suppliers WHERE is_active = 1 ORDER BY name LIMIT 500');
    return rows.map((r) => ({ id: Number(r.id), code: r.code, name: r.name }));
  },

  // ---------- Examinations / spectacle prescriptions ----------
  async listExaminations(q: ExamListQuery) {
    const qb = m().getRepository(OpticalExamination).createQueryBuilder('e').orderBy('e.examinedOn', 'DESC').addOrderBy('e.id', 'DESC').take(500);
    if (q.patientId) qb.andWhere('e.patientId = :patientId', { patientId: q.patientId });
    if (q.from) qb.andWhere('e.examinedOn >= :from', { from: q.from });
    if (q.to) qb.andWhere('e.examinedOn <= :to', { to: q.to });
    if (q.search) qb.andWhere(`(e.examNumber LIKE :search OR e.patientId IN (${PATIENT_SEARCH_SQL}))`, { search: likeTerm(q.search) });
    return serializeExams(m(), await qb.getMany());
  },
  async getExamination(id: number) {
    const exam = await m().getRepository(OpticalExamination).findOneBy({ id });
    if (!exam) throw new NotFoundError('Examination not found');
    return (await serializeExams(m(), [exam]))[0];
  },
  async createExamination(input: ExaminationInput, userId: number) {
    const id = await AppDataSource.transaction(async (manager) => {
      await assertPatient(manager, input.patientId);
      const examinerUserId = input.examinerUserId ?? userId;
      if (input.examinerUserId) await assertUser(manager, input.examinerUserId, 'examinerUserId');
      if (input.examinedOn > todayLocal()) throw new ValidationError('Examination date cannot be in the future');
      const repo = manager.getRepository(OpticalExamination);
      const exam = repo.create({ patientId: input.patientId, examinerUserId, createdByUserId: userId, examNumber: await nextSequenceNumber(manager, 'OPTICIAN_EXAM', 'OPX') });
      applyExamFields(exam, input);
      return (await repo.save(exam)).id;
    });
    return this.getExamination(id);
  },
  async updateExamination(id: number, input: ExaminationUpdate) {
    await AppDataSource.transaction(async (manager) => {
      const repo = manager.getRepository(OpticalExamination);
      const exam = await repo.createQueryBuilder('e').setLock('pessimistic_write').where('e.id = :id', { id }).getOne();
      if (!exam) throw new NotFoundError('Examination not found');
      const used = await manager.getRepository(OpticalOrder).createQueryBuilder('o').where('o.examinationId = :id', { id }).andWhere("o.status <> 'cancelled'").getCount();
      if (used > 0) throw new ConflictError('This prescription is already used by an optical order; record a new examination instead');
      if (input.examinerUserId) await assertUser(manager, input.examinerUserId, 'examinerUserId');
      if (input.examinerUserId !== undefined && input.examinerUserId !== null) exam.examinerUserId = input.examinerUserId;
      applyExamFields(exam, input);
      if (exam.examinedOn > todayLocal()) throw new ValidationError('Examination date cannot be in the future');
      if (exam.validUntil && exam.validUntil < exam.examinedOn) throw new ValidationError('Valid-until cannot precede the examination date');
      await repo.save(exam);
    });
    return this.getExamination(id);
  },

  // ---------- Products ----------
  async listProducts(q: ProductListQuery) {
    const qb = m().getRepository(OpticalProduct).createQueryBuilder('p').orderBy('p.name', 'ASC').take(500);
    if (q.type) qb.andWhere('p.productType = :type', { type: q.type });
    if (q.active !== 'all') qb.andWhere('p.isActive = :active', { active: q.active !== 'false' });
    if (q.search) qb.andWhere('(p.code LIKE :s OR p.name LIKE :s OR p.brand LIKE :s OR p.manufacturer LIKE :s)', { s: likeTerm(q.search) });
    const products = await qb.getMany();
    const stock = await stockMap(m(), products.map((p) => p.id));
    return products.map((p) => serializeProduct(p, stock.get(p.id) ?? 0));
  },
  async getProduct(id: number) {
    const product = await m().getRepository(OpticalProduct).findOneBy({ id });
    if (!product) throw new NotFoundError('Product not found');
    const batches = await m().getRepository(OpticalStockBatch).find({ where: { productId: id }, order: { receivedOn: 'DESC', id: 'DESC' }, take: 500 });
    const receipts = await m().getRepository(OpticalPurchaseReceipt).findBy({ id: In([...new Set(batches.map((b) => b.receiptId))].concat(0)) });
    const rmap = new Map(receipts.map((r) => [r.id, r.receiptNumber]));
    const onHand = batches.reduce((s, b) => s + b.quantityOnHand, 0);
    return { ...serializeProduct(product, onHand), batches: batches.map((b) => ({ ...b, unitCost: Number(b.unitCost), receiptNumber: rmap.get(b.receiptId) ?? null })) };
  },
  async createProduct(input: ProductInput, userId: number) {
    const repo = m().getRepository(OpticalProduct);
    if (await repo.findOneBy({ code: input.code })) throw new ConflictError('Product code already exists');
    const product = repo.create({
      code: input.code, name: input.name, productType: input.productType, brand: nullable(input.brand), manufacturer: nullable(input.manufacturer), colour: nullable(input.colour),
      size: nullable(input.size), lensIndex: nullable(input.lensIndex), attributes: nullable(input.attributes), retailPrice: input.retailPrice.toFixed(2), reorderLevel: input.reorderLevel, isActive: true, createdByUserId: userId,
    });
    try { return serializeProduct(await repo.save(product)); } catch (error) { if ((error as { code?: string }).code === 'ER_DUP_ENTRY') throw new ConflictError('Product code already exists'); throw error; }
  },
  async updateProduct(id: number, input: ProductUpdate) {
    const repo = m().getRepository(OpticalProduct);
    const product = await repo.findOneBy({ id });
    if (!product) throw new NotFoundError('Product not found');
    if (input.name !== undefined) product.name = input.name;
    if (input.productType !== undefined) product.productType = input.productType;
    for (const key of ['brand', 'manufacturer', 'colour', 'size', 'lensIndex', 'attributes'] as const) if (input[key] !== undefined) product[key] = nullable(input[key]);
    if (input.retailPrice !== undefined) product.retailPrice = input.retailPrice.toFixed(2);
    if (input.reorderLevel !== undefined) product.reorderLevel = input.reorderLevel;
    if (input.isActive !== undefined) product.isActive = input.isActive;
    await repo.save(product);
    return this.getProduct(id);
  },

  // ---------- Purchase receipts (stock in) ----------
  async listReceipts(q: ReceiptListQuery) {
    const qb = m().getRepository(OpticalPurchaseReceipt).createQueryBuilder('r').orderBy('r.receivedOn', 'DESC').addOrderBy('r.id', 'DESC').take(500);
    if (q.from) qb.andWhere('r.receivedOn >= :from', { from: q.from });
    if (q.to) qb.andWhere('r.receivedOn <= :to', { to: q.to });
    const rows = await qb.getMany();
    const supplierIds = [...new Set(rows.map((r) => r.supplierId).filter((v): v is number => v != null))];
    const suppliers: Array<{ id: number; name: string }> = supplierIds.length ? await m().query(`SELECT id, name FROM suppliers WHERE id IN (${supplierIds.map(() => '?').join(',')})`, supplierIds) : [];
    const smap = new Map(suppliers.map((s) => [Number(s.id), s.name]));
    return rows.map((r) => ({ ...r, totalCost: Number(r.totalCost), supplierName: r.supplierId ? smap.get(r.supplierId) ?? null : null }));
  },
  async getReceipt(id: number) {
    const receipt = await m().getRepository(OpticalPurchaseReceipt).findOneBy({ id });
    if (!receipt) throw new NotFoundError('Purchase receipt not found');
    return receiptDetail(m(), receipt);
  },
  async createReceipt(input: ReceiptInput, userId: number) {
    if (input.receivedOn > todayLocal()) throw new ValidationError('Receipt date cannot be in the future');
    for (const line of input.lines) if (line.expiryDate && line.expiryDate < input.receivedOn) throw new ValidationError('Expiry date cannot precede the receipt date');
    const id = await AppDataSource.transaction(async (manager) => {
      if (input.supplierId) {
        const rows: Array<{ is_active: number }> = await manager.query('SELECT is_active FROM suppliers WHERE id = ?', [input.supplierId]);
        if (!rows.length) throw new ValidationError('Supplier not found', { field: 'supplierId' });
        if (!Number(rows[0].is_active)) throw new ValidationError('Supplier is inactive', { field: 'supplierId' });
      }
      const productIds = [...new Set(input.lines.map((l) => l.productId))];
      const products = await manager.getRepository(OpticalProduct).findBy({ id: In(productIds) });
      if (products.length !== productIds.length) throw new ValidationError('One or more products were not found');
      const inactive = products.find((p) => !p.isActive);
      if (inactive) throw new ValidationError(`Product ${inactive.code} is inactive`);
      const receiptNumber = await nextSequenceNumber(manager, 'OPTICIAN_RECEIPT', 'OPR');
      const total = input.lines.reduce((s, l) => s + cents(l.unitCost) * l.quantity, 0);
      const receipt = await manager.getRepository(OpticalPurchaseReceipt).save(manager.getRepository(OpticalPurchaseReceipt).create({
        receiptNumber, supplierId: input.supplierId ?? null, receivedOn: input.receivedOn, invoiceReference: nullable(input.invoiceReference), totalCost: fromCents(total), notes: nullable(input.notes), createdByUserId: userId,
      }));
      const batchRepo = manager.getRepository(OpticalStockBatch);
      await batchRepo.save(input.lines.map((l, i) => batchRepo.create({
        productId: l.productId, receiptId: receipt.id, batchNumber: nullable(l.batchNumber) ?? `${receiptNumber}-${i + 1}`, receivedOn: input.receivedOn, expiryDate: l.expiryDate ?? null,
        quantityReceived: l.quantity, quantityOnHand: l.quantity, unitCost: l.unitCost.toFixed(2),
      })));
      return receipt.id;
    });
    return this.getReceipt(id);
  },

  // ---------- Reports ----------
  async salesReport(from: string, to: string) {
    const manager = m();
    const [summary] = await manager.query(
      `SELECT COUNT(*) AS orders, COALESCE(SUM(subtotal),0) AS subtotal, COALESCE(SUM(discount_total),0) AS discount, COALESCE(SUM(net_total),0) AS net, COALESCE(SUM(amount_paid),0) AS paid FROM optical_orders WHERE status <> 'cancelled' AND order_date BETWEEN ? AND ?`, [from, to]);
    const byDay: Array<Record<string, string | number>> = await manager.query(
      `SELECT DATE_FORMAT(order_date, '%Y-%m-%d') AS day, COUNT(*) AS orders, SUM(net_total) AS net, SUM(amount_paid) AS paid FROM optical_orders WHERE status <> 'cancelled' AND order_date BETWEEN ? AND ? GROUP BY order_date ORDER BY order_date`, [from, to]);
    const byType: Array<Record<string, string | number>> = await manager.query(
      `SELECT p.product_type AS productType, SUM(l.quantity) AS quantity, SUM(l.line_total) AS net FROM optical_order_lines l JOIN optical_orders o ON o.id = l.order_id JOIN optical_products p ON p.id = l.product_id WHERE o.status <> 'cancelled' AND o.order_date BETWEEN ? AND ? GROUP BY p.product_type ORDER BY net DESC`, [from, to]);
    const [collections] = await manager.query(
      `SELECT COALESCE(SUM(CASE WHEN kind='payment' AND order_id IS NOT NULL THEN amount ELSE 0 END),0) AS orderPayments, COALESCE(SUM(CASE WHEN kind='payment' AND repair_id IS NOT NULL THEN amount ELSE 0 END),0) AS repairPayments, COALESCE(SUM(CASE WHEN kind='refund' THEN amount ELSE 0 END),0) AS refunds FROM optical_payments WHERE paid_at >= ? AND paid_at < DATE_ADD(?, INTERVAL 1 DAY)`, [from, to]);
    const [repairs] = await manager.query(
      `SELECT COUNT(*) AS delivered, COALESCE(SUM(charges),0) AS charges FROM optical_repairs WHERE status = 'delivered' AND delivered_at >= ? AND delivered_at < DATE_ADD(?, INTERVAL 1 DAY)`, [from, to]);
    const orderPayments = Number(collections.orderPayments); const repairPayments = Number(collections.repairPayments); const refunds = Number(collections.refunds);
    return {
      from, to,
      summary: { orders: Number(summary.orders), subtotal: Number(summary.subtotal), discount: Number(summary.discount), net: Number(summary.net), paid: Number(summary.paid), balance: Number(fromCents(cents(summary.net) - cents(summary.paid))) },
      byDay: byDay.map((r) => ({ day: String(r.day), orders: Number(r.orders), net: Number(r.net), paid: Number(r.paid) })),
      byProductType: byType.map((r) => ({ productType: String(r.productType), quantity: Number(r.quantity), net: Number(r.net) })),
      collections: { orderPayments, repairPayments, refunds, net: Number(fromCents(cents(orderPayments) + cents(repairPayments) - cents(refunds))) },
      repairs: { delivered: Number(repairs.delivered), charges: Number(repairs.charges) },
    };
  },
  async stockReport() {
    const rows: Array<Record<string, string | number | null>> = await m().query(
      `SELECT p.id, p.code, p.name, p.product_type AS productType, p.brand, p.reorder_level AS reorderLevel, p.retail_price AS retailPrice, COALESCE(SUM(b.quantity_on_hand),0) AS onHand, COALESCE(SUM(b.quantity_on_hand * b.unit_cost),0) AS costValue FROM optical_products p LEFT JOIN optical_stock_batches b ON b.product_id = p.id WHERE p.is_active = 1 GROUP BY p.id ORDER BY p.product_type, p.name LIMIT 2000`);
    const products = rows.map((r) => {
      const onHand = Number(r.onHand); const reorderLevel = Number(r.reorderLevel); const retailPrice = Number(r.retailPrice);
      return { id: Number(r.id), code: String(r.code), name: String(r.name), productType: String(r.productType), brand: r.brand == null ? null : String(r.brand), reorderLevel, retailPrice, onHand, costValue: Number(r.costValue), retailValue: Number(fromCents(cents(retailPrice) * onHand)), belowReorder: onHand <= reorderLevel };
    });
    const sumCents = (key: 'costValue' | 'retailValue') => Number(fromCents(products.reduce((s, p) => s + cents(p[key]), 0)));
    return { products, totals: { units: products.reduce((s, p) => s + p.onHand, 0), costValue: sumCents('costValue'), retailValue: sumCents('retailValue'), belowReorder: products.filter((p) => p.belowReorder).length } };
  },
};
