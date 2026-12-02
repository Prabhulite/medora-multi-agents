import { AppDataSource } from '../../../config/data-source.js';
import { InpatientCharge, InventoryBatch, Invoice, InvoiceItem, Medication, Patient, PatientAuditLog, Prescription, StockTransaction } from '../../../database/entities/index.js';
import { assertOpen, lockAccount, today as billingToday } from '../../inpatient-billing/inpatient-billing.shared.js';
import { ConflictError, NotFoundError, ValidationError } from '../../../shared/errors/AppError.js';
import type { AdjustStockInput, DirectPharmacyBillInput, DispensePrescriptionsInput, DispenseStockInput, DisposeStockInput, ImportStockInput, InventoryWorklistInput, ReceiveStockInput, StockMovementListInput } from '../validators/inventory.validators.js';
import { checkImportRows } from './stock-import.js';
import { addPaymentWithin } from '../../billing/services/billing.service.js';
import { nextSequenceNumber } from '../../patients/services/number-sequence.service.js';
import { In, type EntityManager } from 'typeorm';
import { assertNoRecordedAllergy } from '../../clinical/services/allergy-check.js';

/**
 * Puts medicines given at the pharmacy counter onto an admitted patient's running inpatient bill
 * (heading "Pharmacy charges"), to be paid at discharge. The patient must be admitted and the bill still open.
 */
async function chargeToAdmission(manager: EntityManager, patientId: number, lines: Array<{ description: string; quantity: number; unitPrice: number }>, userId: number | null) {
  const [admission] = await manager.query("SELECT id, admission_number AS admissionNumber FROM admissions WHERE patient_id = ? AND status IN ('admitted', 'transferred') ORDER BY id DESC LIMIT 1", [patientId]);
  if (!admission) throw new ValidationError('This patient is not admitted, so the medicines cannot go on an inpatient bill. Choose cash, card, UPI or credit.');
  const account = await lockAccount(manager, Number(admission.id));
  assertOpen(account, 'given more medicines');
  const day = await billingToday(manager);
  let totalCents = 0;
  for (const line of lines) {
    const unitCents = Math.round(line.unitPrice * 100);
    const amountCents = unitCents * line.quantity;
    totalCents += amountCents;
    await manager.getRepository(InpatientCharge).save(manager.getRepository(InpatientCharge).create({
      accountId: account.id, admissionId: Number(admission.id), category: 'pharmacy', billHead: 'pharmacy', chargeDate: day,
      description: line.description.slice(0, 255), chargeMasterId: null, doctorId: null, wardId: null, bedId: null, allocationId: null,
      quantity: line.quantity.toFixed(2), unitPrice: (unitCents / 100).toFixed(2), amount: (amountCents / 100).toFixed(2),
      status: 'active', accrualKey: null, createdByUserId: userId,
    }));
  }
  return { admissionId: Number(admission.id), admissionNumber: String(admission.admissionNumber), amount: totalCents / 100 };
}

export const inventoryService = {
  async catalogWithoutStock(search: string) {
    const escaped = search.replace(/[%_\\]/g, '\\$&');
    return AppDataSource.getRepository(Medication).createQueryBuilder('medication')
      .select(['medication.id', 'medication.medicineCode', 'medication.brandName', 'medication.genericName', 'medication.barcode', 'medication.gstRate'])
      .where('medication.is_active = 1')
      .andWhere('(medication.brand_name LIKE :search OR medication.generic_name LIKE :search OR medication.medicine_code LIKE :search OR medication.barcode LIKE :search)', { search: `%${escaped}%` })
      .andWhere('NOT EXISTS (SELECT 1 FROM inventory_batches batch WHERE batch.medication_id = medication.id AND batch.is_active = 1 AND batch.is_quarantined = 0 AND batch.quantity > 0 AND batch.expiry_date >= CURRENT_DATE())')
      .orderBy('medication.brandName', 'ASC').addOrderBy('medication.id', 'ASC').take(20).getMany();
  },
  async medications(search: string) {
    const escaped = search.replace(/[%_\\]/g, '\\$&');
    return AppDataSource.getRepository(Medication).createQueryBuilder('medication')
      .select(['medication.id', 'medication.medicineCode', 'medication.brandName', 'medication.genericName'])
      .where('EXISTS (SELECT 1 FROM inventory_batches batch WHERE batch.medication_id = medication.id AND batch.is_active = 1 AND batch.is_quarantined = 0 AND batch.quantity > 0 AND batch.expiry_date >= CURRENT_DATE())')
      .andWhere('(medication.brand_name LIKE :search OR medication.generic_name LIKE :search OR medication.medicine_code LIKE :search)', { search: `%${escaped}%` })
      .orderBy('medication.brandName', 'ASC').addOrderBy('medication.id', 'ASC').take(20).getMany();
  },
  async medicationBatches(medicationId: number) {
    const medication = await AppDataSource.getRepository(Medication).exist({ where: { id: medicationId } });
    if (!medication) throw new NotFoundError('Medication not found');
    return AppDataSource.getRepository(InventoryBatch).createQueryBuilder('batch')
      .leftJoinAndSelect('batch.medication', 'medication')
      .where('batch.medication_id = :medicationId AND batch.is_active = 1 AND batch.is_quarantined = 0 AND batch.quantity > 0 AND batch.expiry_date >= CURRENT_DATE()', { medicationId })
      .orderBy('batch.expiryDate', 'ASC').addOrderBy('batch.id', 'ASC').getMany();
  },
  async worklist(input: InventoryWorklistInput) {
    const query = AppDataSource.getRepository(InventoryBatch).createQueryBuilder('batch')
      .leftJoinAndSelect('batch.medication', 'medication').where('batch.is_active = 1');
    const summary = await AppDataSource.getRepository(InventoryBatch).createQueryBuilder('batch')
      .select('COUNT(*)', 'batches')
      .addSelect('COALESCE(SUM(batch.quantity), 0)', 'units')
      .addSelect('COALESCE(SUM(batch.is_quarantined = 0 AND batch.expiry_date >= CURRENT_DATE() AND batch.quantity <= batch.reorder_level), 0)', 'lowStock')
      .addSelect('COALESCE(SUM(batch.is_quarantined = 1), 0)', 'quarantined')
      .addSelect('COALESCE(SUM(batch.quantity > 0 AND batch.expiry_date < CURRENT_DATE()), 0)', 'expired')
      .addSelect('COALESCE(SUM(batch.is_quarantined = 0 AND batch.quantity > 0 AND batch.expiry_date BETWEEN CURRENT_DATE() AND DATE_ADD(CURRENT_DATE(), INTERVAL 90 DAY)), 0)', 'expiring')
      .where('batch.is_active = 1').getRawOne<Record<string, string>>();
    if (input.search) {
      const escaped = input.search.replace(/[%_\\]/g, '\\$&');
      query.andWhere('(medication.brand_name LIKE :search OR medication.generic_name LIKE :search OR medication.medicine_code LIKE :search OR medication.barcode LIKE :search OR batch.batch_number LIKE :search OR batch.storage_location LIKE :search)', { search: `%${escaped}%` });
    }
    if (input.alert === 'low-stock') query.andWhere('batch.is_quarantined = 0 AND batch.expiry_date >= CURRENT_DATE() AND batch.quantity <= batch.reorder_level');
    if (input.alert === 'expired-stock') query.andWhere('batch.quantity > 0 AND batch.expiry_date < CURRENT_DATE()');
    if (input.alert === 'expiring-stock') query.andWhere('batch.is_quarantined = 0 AND batch.quantity > 0 AND batch.expiry_date BETWEEN CURRENT_DATE() AND DATE_ADD(CURRENT_DATE(), INTERVAL 90 DAY)');
    if (input.alert === 'quarantined-stock') query.andWhere('batch.is_quarantined = 1');
    if (input.available === 'true') query.andWhere('batch.is_quarantined = 0 AND batch.quantity > 0 AND batch.expiry_date >= CURRENT_DATE()');
    query.orderBy('batch.expiryDate', 'ASC').addOrderBy('batch.id', 'ASC')
      .skip((input.page - 1) * input.pageSize).take(input.pageSize);
    const [items, total] = await query.getManyAndCount();
    return { items, total, page: input.page, pageSize: input.pageSize, summary: Object.fromEntries(Object.entries(summary ?? {}).map(([key, value]) => [key, Number(value)])) };
  },
  async dashboardActivity() {
    const repository = AppDataSource.getRepository(StockTransaction);
    const totals = await repository.createQueryBuilder('movement')
      .select("COALESCE(SUM(CASE WHEN movement.type = 'receipt' THEN movement.quantity ELSE 0 END), 0)", 'received')
      .addSelect("COALESCE(SUM(CASE WHEN movement.type = 'dispense' THEN -movement.quantity ELSE 0 END), 0)", 'dispensed')
      .where('movement.created_at >= CURRENT_DATE() AND movement.created_at < DATE_ADD(CURRENT_DATE(), INTERVAL 1 DAY)')
      .getRawOne<{ received: string; dispensed: string }>();
    const recent = await repository.find({ relations: { batch: { medication: true } }, order: { createdAt: 'DESC', id: 'DESC' }, take: 8 });
    return { received: Number(totals?.received ?? 0), dispensed: Number(totals?.dispensed ?? 0), recent: recent.map((row) => ({ id: row.id, type: row.type, quantity: row.quantity, createdAt: row.createdAt, medicine: row.batch?.medication?.brandName ?? 'Unknown medicine', batch: row.batch?.batchNumber ?? '—' })) };
  },
  async dailyBillSummary() {
    const row = await AppDataSource.getRepository(Invoice).createQueryBuilder('invoice')
      .select('COUNT(*)', 'bills').addSelect('COALESCE(SUM(invoice.total), 0)', 'sales')
      .where('invoice.notes LIKE :prefix', { prefix: 'Pharmacy bill%' })
      .andWhere('invoice.status != :cancelled', { cancelled: 'cancelled' })
      .andWhere('invoice.created_at >= CURRENT_DATE() AND invoice.created_at < DATE_ADD(CURRENT_DATE(), INTERVAL 1 DAY)')
      .getRawOne<{ bills: string; sales: string }>();
    return { bills: Number(row?.bills ?? 0), sales: Number(row?.sales ?? 0) };
  },
  async recentBills(page = 1) {
    const invoices = await AppDataSource.getRepository(Invoice).createQueryBuilder('invoice')
      .leftJoinAndSelect('invoice.patient', 'patient')
      .where('invoice.notes LIKE :prefix', { prefix: 'Pharmacy bill%' })
      .orderBy('invoice.createdAt', 'DESC').addOrderBy('invoice.id', 'DESC').skip((page - 1) * 20).take(20).getMany();
    return invoices.map((invoice) => ({ id: invoice.id, invoiceNumber: invoice.invoiceNumber, patientName: [invoice.patient?.firstName, invoice.patient?.middleName, invoice.patient?.lastName].filter(Boolean).join(' ') || 'Unknown patient', createdAt: invoice.createdAt, total: Number(invoice.total), balance: Number(invoice.balanceAmount), status: invoice.status }));
  },
  async movements(batchId: number, input: StockMovementListInput) {
    const exists = await AppDataSource.getRepository(InventoryBatch).exist({ where: { id: batchId } });
    if (!exists) throw new NotFoundError('Inventory batch not found');
    const [rows, total] = await AppDataSource.getRepository(StockTransaction).findAndCount({ where: { batchId }, relations: { createdBy: true }, order: { createdAt: 'DESC', id: 'DESC' }, skip: (input.page - 1) * input.pageSize, take: input.pageSize });
    return { items: rows.map((row) => ({ id: row.id, type: row.type, quantity: row.quantity, reference: row.type === 'receipt' ? row.reference : null, notes: ['adjustment', 'quarantine', 'release', 'disposal'].includes(row.type) ? row.notes : null, fefoOverrideReason: row.type === 'dispense' ? row.fefoOverrideReason : null, createdAt: row.createdAt, createdByName: row.createdBy?.fullName ?? null })), total, page: input.page, pageSize: input.pageSize };
  },
  async dispose(batchId: number, input: DisposeStockInput, userId: number) {
    return AppDataSource.transaction(async (manager) => {
      const repo = manager.getRepository(InventoryBatch);
      const batch = await repo.createQueryBuilder('batch').setLock('pessimistic_write').where('batch.id = :batchId AND batch.is_active = 1', { batchId }).getOne();
      if (!batch) throw new NotFoundError('Active inventory batch not found');
      if (batch.quantity !== input.expectedQuantity) throw new ConflictError('Stock changed since this disposal was opened. Refresh and review the batch');
      const [clock] = await manager.query("SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS today");
      if (!batch.isQuarantined && batch.expiryDate >= clock.today) throw new ValidationError('Only quarantined or expired stock can be disposed');
      if (input.quantity > batch.quantity) throw new ValidationError(`Insufficient stock. Available: ${batch.quantity}`);
      batch.quantity -= input.quantity;
      await repo.save(batch);
      const movement = await manager.getRepository(StockTransaction).save({ batchId, type: 'disposal', quantity: -input.quantity, reference: null, notes: input.reason, createdById: userId });
      return { batchId, disposedQuantity: input.quantity, remainingQuantity: batch.quantity, movementId: movement.id };
    });
  },
  async setQuarantine(batchId: number, quarantined: boolean, reason: string, userId: number) {
    return AppDataSource.transaction(async (manager) => {
      const repo = manager.getRepository(InventoryBatch);
      const batch = await repo.createQueryBuilder('batch').setLock('pessimistic_write').where('batch.id = :batchId AND batch.is_active = 1', { batchId }).getOne();
      if (!batch) throw new NotFoundError('Active inventory batch not found');
      if (batch.isQuarantined === quarantined) throw new ConflictError(quarantined ? 'Batch is already quarantined' : 'Batch is not quarantined');
      if (!quarantined) {
        const [clock] = await manager.query("SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS today");
        if (batch.expiryDate < clock.today) throw new ValidationError('Expired stock cannot be released from quarantine');
      }
      batch.isQuarantined = quarantined;
      await repo.save(batch);
      const movement = await manager.getRepository(StockTransaction).save({ batchId, type: quarantined ? 'quarantine' : 'release', quantity: 0, reference: null, notes: reason, createdById: userId });
      return { batchId, isQuarantined: batch.isQuarantined, movementId: movement.id };
    });
  },
  async adjust(batchId: number, input: AdjustStockInput, userId: number) {
    return AppDataSource.transaction(async (manager) => {
      const repo = manager.getRepository(InventoryBatch);
      const batch = await repo.createQueryBuilder('batch').setLock('pessimistic_write').where('batch.id = :batchId', { batchId }).getOne();
      if (!batch || !batch.isActive) throw new NotFoundError('Active inventory batch not found');
      const previousQuantity = batch.quantity;
      if (previousQuantity !== input.expectedQuantity) throw new ConflictError('Stock changed since this count was opened. Refresh and recount before adjusting');
      const difference = input.countedQuantity - previousQuantity;
      if (difference === 0) throw new ValidationError('Counted quantity matches current stock');
      batch.quantity = input.countedQuantity;
      await repo.save(batch);
      const movement = await manager.getRepository(StockTransaction).save({ batchId, type: 'adjustment', quantity: difference, reference: null, notes: input.reason, createdById: userId });
      return { batchId, previousQuantity, countedQuantity: input.countedQuantity, difference, movementId: movement.id };
    });
  },
  async patients(search: string) {
    const escaped = search.replace(/[%_\\]/g, '\\$&');
    const rows = await AppDataSource.getRepository(Patient).createQueryBuilder('patient')
      .select(['patient.id', 'patient.mrdNumber', 'patient.firstName', 'patient.middleName', 'patient.lastName'])
      .where('patient.is_active = 1 AND patient.merged_into_patient_id IS NULL')
      .andWhere('(patient.mrd_number LIKE :search OR patient.first_name LIKE :search OR patient.last_name LIKE :search)', { search: `%${escaped}%` })
      .orderBy('patient.id', 'DESC').take(10).getMany();
    // Admitted patients are marked, so pharmacy can put their medicines on the inpatient bill.
    const admitted = new Map<number, string>(rows.length ? (await AppDataSource.query("SELECT patient_id AS patientId, admission_number AS admissionNumber FROM admissions WHERE status IN ('admitted', 'transferred') AND patient_id IN (?)", [rows.map((r) => r.id)]) as Array<{ patientId: number; admissionNumber: string }>).map((r) => [Number(r.patientId), r.admissionNumber]) : []);
    return rows.map((patient) => ({ id: patient.id, mrdNumber: patient.mrdNumber, fullName: [patient.firstName, patient.middleName, patient.lastName].filter(Boolean).join(' '), admissionNumber: admitted.get(patient.id) ?? null }));
  },
  async dispenses(patientId: number) {
    const rows = await AppDataSource.getRepository(StockTransaction).find({ where: { patientId, type: 'dispense' }, relations: { batch: { medication: true }, prescription: true, createdBy: true }, order: { createdAt: 'DESC' }, take: 200 });
    return rows.map((row) => ({ ...row, createdBy: row.createdBy ? { id: row.createdBy.id, fullName: row.createdBy.fullName } : null }));
  },
  list(filters: { medicationId?: number; lowStock?: boolean }) {
    const query = AppDataSource.getRepository(InventoryBatch).createQueryBuilder('batch')
      .leftJoinAndSelect('batch.medication', 'medication')
      .where('batch.is_active = 1')
      .orderBy('batch.expiry_date', 'ASC').addOrderBy('batch.updated_at', 'DESC');
    if (filters.medicationId) query.andWhere('batch.medication_id = :medicationId', { medicationId: filters.medicationId });
    if (filters.lowStock) query.andWhere('batch.is_quarantined = 0 AND batch.expiry_date >= CURRENT_DATE() AND batch.quantity <= batch.reorder_level');
    return query.getMany();
  },
  async receive(input: ReceiveStockInput, userId: number | null) {
    return AppDataSource.transaction((manager) => this.receiveWithin(manager, input, userId));
  },
  /** Checks an Excel/CSV stock sheet; with commit=true and no errors, adds new medicines and receives every row in one transaction. */
  async importStock(input: ImportStockInput, userId: number | null) {
    return AppDataSource.transaction(async (manager) => {
      const checked = await checkImportRows(manager, input.rows);
      const summary = { rows: checked.length, errors: checked.filter((r) => r.status === 'error').length, newMedicines: new Set(checked.filter((r) => r.status === 'ok' && r.isNewMedicine).map((r) => r.medicineKey)).size, units: checked.reduce((t, r) => t + (r.status === 'ok' ? r.quantity : 0), 0), value: Number(checked.reduce((t, r) => t + (r.status === 'ok' ? r.quantity * r.purchasePrice : 0), 0).toFixed(2)) };
      const preview = checked.map(({ row, status, message, isNewMedicine, medicineName, batchNumber, expiryDate, quantity, purchasePrice, sellingPrice }) => ({ row, status, message, isNewMedicine, medicineName, batchNumber, expiryDate, quantity, purchasePrice, sellingPrice }));
      if (!input.commit) return { committed: false, summary, rows: preview };
      if (summary.errors && !input.skipErrors) throw new ValidationError(`Fix the ${summary.errors} row(s) marked in red, then import again. Nothing was saved.`, { rows: preview });
      // skipErrors: import the good rows and leave the red ones out (they are listed in the result).
      if (!checked.some((r) => r.status === 'ok')) throw new ValidationError('No row can be imported. Nothing was saved.', { rows: preview });
      const created = new Map<string, number>();
      const touched = new Set<number>();
      for (const row of checked.filter((r) => r.status === 'ok')) {
        let medicationId: number | undefined = row.medicationId ?? undefined;
        if (!medicationId) {
          medicationId = created.get(row.medicineKey);
          if (!medicationId) {
            const medRepo = manager.getRepository(Medication);
            const saved = await medRepo.save(medRepo.create({ medicineCode: row.medicineCode, brandName: row.brandName, genericName: row.genericName, form: row.form, strength: row.strength, unit: row.unit, hsnCode: row.hsnCode, gstRate: row.gstRate === null ? null : row.gstRate.toFixed(2), isActive: true }));
            medicationId = saved.id; created.set(row.medicineKey, saved.id);
          }
        }
        // A sheet that gives HSN / GST fills them in for medicines already on the list too.
        if (row.medicationId && (row.hsnCode || row.gstRate !== null)) await manager.getRepository(Medication).update(row.medicationId, { ...(row.hsnCode ? { hsnCode: row.hsnCode } : {}), ...(row.gstRate !== null ? { gstRate: row.gstRate.toFixed(2) } : {}) });
        // Replace mode (today's full stock from the pharmacy software): an existing batch is set to the sheet's
        // quantity and price instead of being topped up; the difference is recorded as a stock-count adjustment.
        const existing = input.mode === 'replace'
          ? await manager.getRepository(InventoryBatch).findOne({ where: { medicationId, batchNumber: row.batchNumber }, lock: { mode: 'pessimistic_write' } })
          : null;
        if (existing) {
          const difference = row.quantity - existing.quantity;
          existing.quantity = row.quantity; existing.purchasePrice = row.purchasePrice.toFixed(2); existing.sellingPrice = row.sellingPrice.toFixed(2);
          if (row.storageLocation) existing.storageLocation = row.storageLocation;
          existing.isActive = true;
          await manager.getRepository(InventoryBatch).save(existing);
          if (difference !== 0) await manager.getRepository(StockTransaction).save(manager.getRepository(StockTransaction).create({ batchId: existing.id, type: 'adjustment', quantity: difference, reference: input.reference ?? 'Stock count import', notes: 'Set to the quantity in the stock sheet', createdById: userId }));
          touched.add(existing.id);
          continue;
        }
        await this.receiveWithin(manager, { medicationId, batchNumber: row.batchNumber, expiryDate: row.expiryDate, purchasePrice: row.purchasePrice, sellingPrice: row.sellingPrice, quantity: row.quantity, reorderLevel: row.reorderLevel, storageLocation: row.storageLocation, reference: input.reference ?? 'Excel import', notes: `Imported from sheet row ${row.row}` }, userId);
        if (input.mode === 'replace') { const [b] = await manager.query('SELECT id FROM inventory_batches WHERE medication_id = ? AND batch_number = ?', [medicationId, row.batchNumber]); if (b) touched.add(Number(b.id)); }
      }
      // Replace mode: a batch with stock that is not in today's sheet has run out at the pharmacy, so it goes to 0.
      let zeroed = 0;
      if (input.mode === 'replace') {
        const left: Array<{ id: number; quantity: number }> = await manager.query('SELECT id, quantity FROM inventory_batches WHERE quantity > 0');
        for (const batch of left.filter((x) => !touched.has(Number(x.id)))) {
          await manager.query('UPDATE inventory_batches SET quantity = 0 WHERE id = ?', [batch.id]);
          await manager.getRepository(StockTransaction).save(manager.getRepository(StockTransaction).create({ batchId: Number(batch.id), type: 'adjustment', quantity: -Number(batch.quantity), reference: input.reference ?? 'Stock count import', notes: 'Not in the stock sheet: set to 0', createdById: userId }));
          zeroed += 1;
        }
      }
      return { committed: true, summary: { ...summary, zeroedBatches: zeroed }, rows: preview };
    });
  },
  async receiveWithin(manager: EntityManager, input: ReceiveStockInput, userId: number | null) {
    {
      const medication = await manager.getRepository(Medication).createQueryBuilder('medication').setLock('pessimistic_write').where('medication.id = :id', { id: input.medicationId }).andWhere('medication.is_active = 1').getOne();
      if (!medication) throw new NotFoundError('Medication not found or inactive');
      const repo = manager.getRepository(InventoryBatch);
      let batch = await repo.findOne({ where: { medicationId: input.medicationId, batchNumber: input.batchNumber }, lock: { mode: 'pessimistic_write' } });
      if (batch) {
        if (batch.expiryDate !== input.expiryDate) throw new ConflictError('Existing batch has a different expiry date');
        batch.purchasePrice = input.purchasePrice.toFixed(2); batch.sellingPrice = input.sellingPrice.toFixed(2);
        batch.quantity += input.quantity; batch.reorderLevel = input.reorderLevel; batch.storageLocation = input.storageLocation ?? null; batch.isActive = true;
      } else {
        batch = repo.create({ medicationId: input.medicationId, batchNumber: input.batchNumber, expiryDate: input.expiryDate, purchasePrice: input.purchasePrice.toFixed(2), sellingPrice: input.sellingPrice.toFixed(2), quantity: input.quantity, reorderLevel: input.reorderLevel, storageLocation: input.storageLocation ?? null, isActive: true });
      }
      batch = await repo.save(batch);
      await manager.getRepository(StockTransaction).save(manager.getRepository(StockTransaction).create({ batchId: batch.id, type: 'receipt', quantity: input.quantity, reference: input.reference ?? null, notes: input.notes ?? null, createdById: userId }));
      return repo.findOne({ where: { id: batch.id }, relations: { medication: true } });
    }
  },
  async dispense(input: DispenseStockInput, userId: number | null) {
    return AppDataSource.transaction(async (manager) => {
      const result = await this.dispenseWithin(manager, input, userId);
      // Emergency / counter issue to an admitted patient: goes on the running inpatient bill.
      if (input.chargeToAdmission && input.patientId) {
        const batch = await manager.getRepository(InventoryBatch).findOne({ where: { id: input.batchId }, relations: { medication: true } });
        await chargeToAdmission(manager, input.patientId, [{ description: `${batch!.medication.brandName} / ${batch!.batchNumber}${input.prescriptionId ? '' : ' (no prescription)'}`, quantity: input.quantity, unitPrice: Number(batch!.sellingPrice) }], userId);
      }
      return result;
    });
  },
  async createDirectBill(input: DirectPharmacyBillInput, userId: number | null) {
    return AppDataSource.transaction(async (manager) => {
      const patient = await manager.getRepository(Patient).createQueryBuilder('patient').setLock('pessimistic_write').where('patient.id = :id', { id: input.patientId }).getOne();
      if (!patient || !patient.isActive || patient.mergedIntoPatientId) throw new NotFoundError('Active patient not found');
      const invoiceNumber = await nextSequenceNumber(manager, 'INV', 'INV', 6);
      const lines: Array<{ medicineName: string; batchNumber: string; quantity: number; unitPrice: number; amount: number; gstRate: string | null; medicationId?: number }> = [];
      const stockedItems = input.items.filter((item): item is Extract<typeof item, { batchId: number }> => 'batchId' in item).sort((a, b) => a.batchId - b.batchId);
      const unstockedItems = input.items.filter((item): item is Extract<typeof item, { medicationId: number }> => 'medicationId' in item).sort((a, b) => a.medicationId - b.medicationId);
      for (const item of stockedItems) {
        await this.dispenseWithin(manager, { batchId: item.batchId, quantity: item.quantity, patientId: input.patientId, reference: invoiceNumber, notes: 'Direct pharmacy bill' }, userId);
        const batch = await manager.getRepository(InventoryBatch).findOneOrFail({ where: { id: item.batchId }, relations: { medication: true } });
        const unitPrice = Number(batch.sellingPrice);
        if (item.expectedUnitPrice !== undefined && Math.round(item.expectedUnitPrice * 100) !== Math.round(unitPrice * 100)) throw new ConflictError(`${batch.medication.brandName}: the price changed. Refresh the medicine and review the bill.`);
        lines.push({ medicineName: batch.medication.brandName, batchNumber: batch.batchNumber, quantity: item.quantity, unitPrice, amount: Number((unitPrice * item.quantity).toFixed(2)), gstRate: batch.medication.gstRate });
      }
      for (const item of unstockedItems) {
        const medicine = await manager.getRepository(Medication).createQueryBuilder('medication').setLock('pessimistic_write').where('medication.id = :id AND medication.is_active = 1', { id: item.medicationId }).getOne();
        if (!medicine) throw new NotFoundError('Active medicine not found');
        const available = await manager.getRepository(InventoryBatch).createQueryBuilder('batch').setLock('pessimistic_write')
          .where('batch.medication_id = :id AND batch.is_active = 1 AND batch.is_quarantined = 0 AND batch.quantity > 0 AND batch.expiry_date >= CURRENT_DATE()', { id: item.medicationId }).getOne();
        if (available) throw new ConflictError(`${medicine.brandName}: stock is now available. Select a batch instead.`);
        await assertNoRecordedAllergy(manager, input.patientId, [medicine.brandName, medicine.genericName]);
        const unitPrice = Number(item.unitPrice.toFixed(2));
        if (unitPrice <= 0) throw new ValidationError('Enter a price of at least 0.01');
        lines.push({ medicineName: medicine.brandName, batchNumber: '—', quantity: item.quantity, unitPrice, amount: Number((unitPrice * item.quantity).toFixed(2)), gstRate: medicine.gstRate, medicationId: medicine.id });
      }
      const total = Number(lines.reduce((sum, line) => sum + line.amount, 0).toFixed(2));
      if (input.amountReceived > total) throw new ValidationError('Amount received cannot exceed the bill total');
      const repo = manager.getRepository(Invoice);
      const invoice = await repo.save(repo.create({ invoiceNumber, patientId: input.patientId, status: 'open', subtotal: total.toFixed(2), discount: '0.00', tax: '0.00', total: total.toFixed(2), paidAmount: '0.00', balanceAmount: total.toFixed(2), dueDate: null, notes: 'Pharmacy bill - direct sale', createdById: userId }));
      await manager.getRepository(InvoiceItem).save(lines.map((line) => manager.getRepository(InvoiceItem).create({ invoiceId: invoice.id, chargeId: null, gstRate: line.gstRate, description: (line.medicationId ? `${line.medicineName} · From shelf (not in system stock)` : `${line.medicineName} · Batch ${line.batchNumber}`).slice(0, 255), quantity: line.quantity.toFixed(2), unitPrice: line.unitPrice.toFixed(2), total: line.amount.toFixed(2) })));
      for (const line of lines.filter((item) => item.medicationId)) {
        await manager.query('INSERT INTO pharmacy_unstocked_sales (prescription_id, patient_id, medication_id, quantity, unit_price, invoice_id, invoice_number, created_by_id) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?)', [input.patientId, line.medicationId, line.quantity, line.unitPrice.toFixed(2), invoice.id, invoiceNumber, userId]);
        await manager.getRepository(PatientAuditLog).save({ patientId: input.patientId, action: 'pharmacy_dispensed', changedById: userId, changeSummary: `Medicine billed without system stock: ${line.quantity} unit(s)`, beforeData: null, afterData: JSON.stringify({ invoiceId: invoice.id, medicationId: line.medicationId, quantity: line.quantity, withoutStock: true }) });
      }
      if (input.amountReceived > 0 && input.method !== 'credit') await addPaymentWithin(manager, invoice.id, { amount: input.amountReceived, method: input.method, referenceNumber: input.reference ?? 'Pharmacy counter' }, userId);
      return { id: invoice.id, invoiceNumber, total };
    });
  },
  /** Dispenses the chosen prescription lines for one patient in one go, taking the earliest-expiry batches first. All or nothing. */
  async dispensePrescriptions(input: DispensePrescriptionsInput, userId: number | null) {
    return AppDataSource.transaction(async (manager) => {
      const lines: Array<{ prescriptionId: number; medicineName: string; batchNumber: string; expiryDate: string; quantity: number; unitPrice: number; amount: number; gstRate?: string | null; withoutStock?: boolean; medicationId?: number }> = [];
      const [clock] = await manager.query("SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS today");
      // 'inpatient': an admitted patient's medicines go on the running inpatient bill (paid at discharge), not a pharmacy bill.
      const toAdmission = input.bill?.method === 'inpatient';
      // The bill number is taken first so every stock movement can point to it (used to reprint the bill).
      const invoiceNumber = input.bill && !toAdmission ? await nextSequenceNumber(manager, 'INV', 'INV', 6) : null;
      const rxNumbers = new Set<string>();
      for (const item of input.items) {
        const rx = await manager.getRepository(Prescription).findOne({ where: { id: item.prescriptionId }, relations: { medication: true } });
        if (!rx || rx.patientId !== input.patientId || rx.status !== 'active' || !rx.medicationId) throw new ValidationError('A selected prescription is no longer waiting for this patient. Refresh and try again.');
        // The shelf has it but the system shows no stock: bill at the typed rate, leave stock alone, and list it for correction.
        if (item.withoutStock) {
          const [given] = await manager.query(
            `SELECT COALESCE((SELECT SUM(-quantity) FROM stock_transactions WHERE type = 'dispense' AND prescription_id = ?), 0)
                  + COALESCE((SELECT SUM(quantity) FROM pharmacy_unstocked_sales WHERE prescription_id = ?), 0) AS qty`, [rx.id, rx.id]);
          const left = rx.quantityPrescribed == null ? item.quantity : Number(rx.quantityPrescribed) - Number(given.qty);
          if (item.quantity > left) throw new ValidationError(`${rx.medicineName}: only ${left} left to give.`);
          const unitPrice = Number(item.unitPrice!.toFixed(2));
          lines.push({ prescriptionId: rx.id, medicationId: rx.medicationId, medicineName: rx.medicineName, batchNumber: '—', expiryDate: '', quantity: item.quantity, unitPrice, amount: Number((unitPrice * item.quantity).toFixed(2)), gstRate: rx.medication?.gstRate && Number(rx.medication.gstRate) > 0 ? rx.medication.gstRate : null, withoutStock: true });
          continue;
        }
        const batches = await manager.getRepository(InventoryBatch).createQueryBuilder('b')
          .setLock('pessimistic_write')
          .where('b.medication_id = :medicationId AND b.is_active = 1 AND b.is_quarantined = 0 AND b.quantity > 0 AND b.expiry_date >= :today', { medicationId: rx.medicationId, today: clock.today })
          .orderBy('b.expiry_date', 'ASC').addOrderBy('b.id', 'ASC').getMany();
        const available = batches.reduce((total, b) => total + b.quantity, 0);
        if (available < item.quantity) throw new ValidationError(`${rx.medicineName}: only ${available} in stock, ${item.quantity} selected.`);
        let need = item.quantity;
        for (const batch of batches) {
          if (need <= 0) break;
          const take = Math.min(need, batch.quantity);
          await this.dispenseWithin(manager, { batchId: batch.id, quantity: take, patientId: input.patientId, prescriptionId: rx.id, reference: invoiceNumber ?? (rx.opPrescriptionId ? `Prescription ${rx.opPrescriptionId}` : 'Prescription dispense') }, userId);
          const unitPrice = Number(batch.sellingPrice);
          lines.push({ prescriptionId: rx.id, medicineName: rx.medicineName, batchNumber: batch.batchNumber, expiryDate: batch.expiryDate, quantity: take, unitPrice, amount: Number((unitPrice * take).toFixed(2)), gstRate: rx.medication?.gstRate && Number(rx.medication.gstRate) > 0 ? rx.medication.gstRate : null });
          need -= take;
        }
      }
      const total = Number(lines.reduce((t, l) => t + l.amount, 0).toFixed(2));
      const recordUnstocked = async (invoiceId: number | null) => {
        for (const l of lines.filter((x) => x.withoutStock)) {
          await manager.query('INSERT INTO pharmacy_unstocked_sales (prescription_id, patient_id, medication_id, quantity, unit_price, invoice_id, invoice_number, created_by_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [l.prescriptionId, input.patientId, l.medicationId, l.quantity, l.unitPrice.toFixed(2), invoiceId, invoiceId ? invoiceNumber : null, userId]);
        }
      };
      if (toAdmission) {
        const posted = await chargeToAdmission(manager, input.patientId, lines.map((l) => ({ description: `${l.medicineName} / ${l.withoutStock ? 'from shelf' : l.batchNumber}`, quantity: l.quantity, unitPrice: l.unitPrice })), userId);
        await recordUnstocked(null);
        return { patientId: input.patientId, lines, total, invoice: null, inpatient: posted };
      }
      if (!input.bill || !invoiceNumber) { await recordUnstocked(null); return { patientId: input.patientId, lines, total, invoice: null }; }
      for (const item of input.items) {
        const [row] = await manager.query('SELECT op.rx_number AS rx FROM prescriptions p LEFT JOIN op_prescriptions op ON op.id = p.op_prescription_id WHERE p.id = ?', [item.prescriptionId]);
        if (row?.rx) rxNumbers.add(row.rx);
      }
      const received = input.bill.method === 'credit' ? 0 : Math.min(Number(input.bill.amountReceived ?? 0), total);
      const invoiceRepo = manager.getRepository(Invoice);
      const invoice = await invoiceRepo.save(invoiceRepo.create({
        invoiceNumber, patientId: input.patientId, status: 'open', subtotal: total.toFixed(2), discount: '0.00', tax: '0.00', total: total.toFixed(2), paidAmount: '0.00', balanceAmount: total.toFixed(2), dueDate: null,
        notes: `Pharmacy bill${rxNumbers.size ? ` - ${[...rxNumbers].join(', ')}` : ''}`, createdById: userId,
      }));
      await manager.getRepository(InvoiceItem).save(lines.map((l) => manager.getRepository(InvoiceItem).create({ invoiceId: invoice.id, chargeId: null, gstRate: l.gstRate ?? null, description: (l.withoutStock ? `${l.medicineName} · From shelf (not in system stock)` : `${l.medicineName} · Batch ${l.batchNumber}`).slice(0, 255), quantity: l.quantity.toFixed(2), unitPrice: l.unitPrice.toFixed(2), total: l.amount.toFixed(2) })));
      await recordUnstocked(invoice.id);
      if (received > 0) await addPaymentWithin(manager, invoice.id, { amount: received, method: input.bill.method as 'cash' | 'card' | 'upi' | 'bank_transfer', referenceNumber: input.bill.reference ?? 'Pharmacy counter' }, userId);
      const saved = await invoiceRepo.findOneOrFail({ where: { id: invoice.id } });
      return { patientId: input.patientId, lines, total, invoice: { id: saved.id, invoiceNumber: saved.invoiceNumber, total: Number(saved.total), paidAmount: Number(saved.paidAmount), balanceAmount: Number(saved.balanceAmount), status: saved.status } };
    });
  },
  /** Medicines with their HSN code and GST %, for the "Medicine HSN & GST" screen. */
  async medicationTaxList(search?: string) {
    const q = AppDataSource.getRepository(Medication).createQueryBuilder('m').where('m.is_active = 1');
    if (search) q.andWhere('(m.brand_name LIKE :s OR m.generic_name LIKE :s OR m.medicine_code LIKE :s)', { s: `%${search.replace(/[%_\\]/g, '\\$&')}%` });
    const rows = await q.orderBy('m.brandName', 'ASC').take(500).getMany();
    return rows.map((m) => ({ id: m.id, medicineCode: m.medicineCode, brandName: m.brandName, genericName: m.genericName, form: m.form, strength: m.strength, hsnCode: m.hsnCode, gstRate: m.gstRate === null ? null : Number(m.gstRate) }));
  },
  async updateMedicationTax(id: number, input: { hsnCode: string | null; gstRate?: number | null }) {
    const repo = AppDataSource.getRepository(Medication);
    const med = await repo.findOne({ where: { id } });
    if (!med) throw new NotFoundError('Medicine not found');
    med.hsnCode = input.hsnCode;
    if (input.gstRate !== undefined) med.gstRate = input.gstRate === null ? null : input.gstRate.toFixed(2);
    const saved = await repo.save(med);
    return { id: saved.id, hsnCode: saved.hsnCode, gstRate: saved.gstRate === null ? null : Number(saved.gstRate) };
  },
  /**
   * Sets HSN and/or GST % on many medicines at once. A field that is left out is not changed,
   * so "set 5% GST on these 40" keeps each medicine's own HSN code.
   */
  async bulkUpdateMedicationTax(input: { ids: number[]; hsnCode?: string | null; gstRate?: number | null }) {
    const ids = [...new Set(input.ids)];
    return AppDataSource.transaction(async (manager) => {
      const found = await manager.getRepository(Medication).createQueryBuilder('m').select('m.id', 'id').where('m.id IN (:...ids)', { ids }).getRawMany<{ id: number }>();
      if (found.length !== ids.length) throw new NotFoundError('Some medicines were not found; refresh the list and try again');
      const set: Record<string, unknown> = {};
      if (input.hsnCode !== undefined) set.hsnCode = input.hsnCode;
      if (input.gstRate !== undefined) set.gstRate = input.gstRate === null ? null : input.gstRate.toFixed(2);
      await manager.getRepository(Medication).createQueryBuilder().update(Medication).set(set).where('id IN (:...ids)', { ids }).execute();
      const rows = await manager.getRepository(Medication).findBy({ id: In(ids) });
      return rows.map((m) => ({ id: m.id, hsnCode: m.hsnCode, gstRate: m.gstRate === null ? null : Number(m.gstRate) }));
    });
  },
  /** Everything needed to print (or reprint) a pharmacy bill: lines come from the stock movements stamped with the bill number. */
  async pharmacyBill(invoiceId: number) {
    const invoice = await AppDataSource.getRepository(Invoice).findOne({ where: { id: invoiceId }, relations: { patient: true, payments: true } });
    if (!invoice) throw new NotFoundError('Bill not found');
    const lines = await AppDataSource.query(
      `SELECT m.brand_name AS medicineName, m.generic_name AS genericName, m.hsn_code AS hsnCode, m.gst_rate AS gstRate, b.batch_number AS batchNumber,
         DATE_FORMAT(b.expiry_date, '%Y-%m-%d') AS expiryDate, -t.quantity AS quantity, b.selling_price AS unitPrice
       FROM stock_transactions t JOIN inventory_batches b ON b.id = t.batch_id JOIN medications m ON m.id = b.medication_id
       WHERE t.type = 'dispense' AND t.reference = ? ORDER BY t.id`, [invoice.invoiceNumber]);
    // Medicines billed without system stock (shelf had them) print too, without a batch.
    const unstocked = await AppDataSource.query(
      `SELECT m.brand_name AS medicineName, m.generic_name AS genericName, m.hsn_code AS hsnCode, m.gst_rate AS gstRate, '—' AS batchNumber,
         NULL AS expiryDate, s.quantity, s.unit_price AS unitPrice
       FROM pharmacy_unstocked_sales s JOIN medications m ON m.id = s.medication_id WHERE s.invoice_id = ? ORDER BY s.id`, [invoice.id]);
    lines.push(...unstocked);
    if (!lines.length) throw new NotFoundError('This invoice is not a pharmacy bill');
    const [doctor] = await AppDataSource.query(
      `SELECT DISTINCT d.name AS doctorName, op.rx_number AS rxNumber FROM prescriptions p
       LEFT JOIN op_prescriptions op ON op.id = p.op_prescription_id LEFT JOIN doctor_master d ON d.id = op.doctor_id
       WHERE p.id IN (SELECT prescription_id FROM stock_transactions WHERE reference = ? UNION SELECT prescription_id FROM pharmacy_unstocked_sales WHERE invoice_id = ?) LIMIT 1`, [invoice.invoiceNumber, invoice.id]);
    const p = invoice.patient;
    return {
      invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber, billedAt: invoice.createdAt, status: invoice.status,
      patientName: [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' '), patientMrdNumber: p.mrdNumber,
      doctorName: doctor?.doctorName ?? null, rxNumber: doctor?.rxNumber ?? null,
      lines: lines.map((l: Record<string, unknown>) => { const quantity = Number(l.quantity); const unitPrice = Number(l.unitPrice); return { medicineName: l.medicineName, genericName: l.genericName, hsnCode: l.hsnCode ?? null, gstRate: l.gstRate == null ? null : Number(l.gstRate), batchNumber: l.batchNumber, expiryDate: l.expiryDate, quantity, unitPrice, amount: Number((quantity * unitPrice).toFixed(2)) }; }),
      total: Number(invoice.total), paidAmount: Number(invoice.paidAmount), balanceAmount: Number(invoice.balanceAmount),
      payments: (invoice.payments ?? []).map((pay) => ({ amount: Number(pay.amount), method: pay.method, paidAt: pay.paidAt })),
    };
  },
  async dispenseWithin(manager: EntityManager, input: DispenseStockInput, userId: number | null) {
    {
      if (input.patientId) {
        const patient = await manager.getRepository(Patient).createQueryBuilder('patient')
          .setLock('pessimistic_write')
          .where('patient.id = :id', { id: input.patientId })
          .getOne();
        if (!patient || !patient.isActive || patient.mergedIntoPatientId) throw new NotFoundError('Active patient not found');
      }
      let prescription: Prescription | null = null;
      if (input.prescriptionId) {
        prescription = await manager.getRepository(Prescription).createQueryBuilder('prescription').setLock('pessimistic_write').where('prescription.id = :id', { id: input.prescriptionId }).getOne();
        if (!prescription || prescription.status !== 'active' || prescription.patientId !== input.patientId || !prescription.medicationId || !prescription.quantityPrescribed) throw new ValidationError('Active catalog prescription with a prescribed quantity for this patient is required');
      }
      const repo = manager.getRepository(InventoryBatch);
      const target = await repo.findOne({ where: { id: input.batchId }, select: { id: true, medicationId: true } });
      if (!target) throw new NotFoundError('Inventory batch not found');
      await manager.getRepository(Medication).createQueryBuilder('medication').setLock('pessimistic_write').where('medication.id = :id', { id: target.medicationId }).getOne();
      const batch = await repo.findOne({ where: { id: input.batchId, isActive: true }, relations: { medication: true }, lock: { mode: 'pessimistic_write' } });
      if (!batch) throw new NotFoundError('Inventory batch not found');
      if (batch.isQuarantined) throw new ValidationError('Cannot dispense a quarantined batch');
      const [clock] = await manager.query("SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS today");
      if (batch.expiryDate < clock.today) throw new ValidationError('Cannot dispense an expired batch');
      if (batch.quantity < input.quantity) throw new ValidationError(`Insufficient stock. Available: ${batch.quantity}`);
      const earliestEligible = await repo.createQueryBuilder('candidate')
        .setLock('pessimistic_write')
        .where('candidate.medication_id = :medicationId AND candidate.is_active = 1 AND candidate.is_quarantined = 0 AND candidate.quantity >= :quantity AND candidate.expiry_date >= :today', { medicationId: batch.medicationId, quantity: input.quantity, today: clock.today })
        .orderBy('candidate.expiry_date', 'ASC').addOrderBy('candidate.id', 'ASC').getOne();
      const needsFefoReason = !!earliestEligible && earliestEligible.expiryDate < batch.expiryDate;
      if (needsFefoReason && !input.fefoOverrideReason) throw new ValidationError(`Batch ${earliestEligible.batchNumber} expires sooner and has enough stock. Use that batch, or give a reason for using this one`);
      if (prescription) {
        if (batch.medicationId !== prescription.medicationId) throw new ValidationError('Batch medication does not match the prescription');
        const prescribedQuantity = prescription.quantityPrescribed;
        if (prescribedQuantity == null) throw new ValidationError('Prescription quantity is required');
        const result = await manager.getRepository(StockTransaction).createQueryBuilder('transaction').select('COALESCE(SUM(-transaction.quantity), 0)', 'dispensed').where('transaction.prescription_id = :prescriptionId', { prescriptionId: prescription.id }).andWhere('transaction.type = :type', { type: 'dispense' }).getRawOne<{ dispensed: string }>();
        const remaining = prescribedQuantity - Number(result?.dispensed ?? 0);
        if (input.quantity > remaining) throw new ValidationError(`Dispense exceeds prescribed quantity. Remaining: ${remaining}`);
      }
      if (input.patientId) {
        await assertNoRecordedAllergy(manager, input.patientId, [batch.medication.brandName, batch.medication.genericName, prescription?.medicineName]);
      }
      batch.quantity -= input.quantity; await repo.save(batch);
      const transaction = await manager.getRepository(StockTransaction).save(manager.getRepository(StockTransaction).create({ batchId: batch.id, type: 'dispense', quantity: -input.quantity, patientId: input.patientId ?? null, prescriptionId: prescription?.id ?? null, reference: input.reference ?? null, notes: input.notes ?? null, fefoOverrideReason: needsFefoReason ? input.fefoOverrideReason ?? null : null, createdById: userId }));
      if (input.patientId) await manager.getRepository(PatientAuditLog).save({ patientId: input.patientId, action: 'pharmacy_dispensed', changedById: userId, changeSummary: `Medication dispensed: ${input.quantity} unit${input.quantity === 1 ? '' : 's'}`, beforeData: null, afterData: JSON.stringify({ transactionId: transaction.id, batchId: batch.id, prescriptionId: prescription?.id ?? null, medicationId: batch.medicationId, quantity: input.quantity }) });
      return repo.findOne({ where: { id: batch.id }, relations: { medication: true } });
    }
  },
};
