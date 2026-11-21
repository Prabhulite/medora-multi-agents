import type { EntityManager } from 'typeorm';
import { StoreBatch } from '../../database/entities/StoreBatch.js';
import { StoreStockLedger, type StoreMovementType } from '../../database/entities/StoreStockLedger.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';

/** Money helpers: values are kept as integer paise while computing and stored as decimal strings. */
export const paise = (value: string | number) => Math.round(Number(value) * 100);
export const fromPaise = (value: number) => (value / 100).toFixed(2);
export const lineTotal = (quantity: number, unitCost: string | number) => fromPaise(quantity * paise(unitCost));
export const num = (value: unknown) => (value == null ? 0 : Number(value));
export const isDup = (error: unknown) => (error as { code?: string }).code === 'ER_DUP_ENTRY';

export async function lockBatch(m: EntityManager, id: number): Promise<StoreBatch> {
  const batch = await m.getRepository(StoreBatch).createQueryBuilder('b').setLock('pessimistic_write').where('b.id = :id', { id }).getOne();
  if (!batch) throw new NotFoundError('Store batch not found');
  return batch;
}

export async function lockRow<T extends object>(m: EntityManager, entity: new () => T, id: number, label: string): Promise<T> {
  const row = await m.getRepository(entity).createQueryBuilder('row').setLock('pessimistic_write').where('row.id = :id', { id }).getOne();
  if (!row) throw new NotFoundError(`${label} not found`);
  return row;
}

export interface LedgerInput {
  batch: StoreBatch; movementType: StoreMovementType; referenceType: string; referenceId: number; referenceNumber: string;
  qtyIn?: number; qtyOut?: number; movementDate: string; notes?: string | null; userId: number;
}

/** Writes one ledger row; `batch.quantity` must already hold the post-movement balance. */
export async function writeLedger(m: EntityManager, input: LedgerInput) {
  await m.getRepository(StoreStockLedger).insert({
    storeId: input.batch.storeId, itemId: input.batch.itemId, batchId: input.batch.id, movementType: input.movementType,
    referenceType: input.referenceType, referenceId: input.referenceId, referenceNumber: input.referenceNumber,
    qtyIn: input.qtyIn ?? 0, qtyOut: input.qtyOut ?? 0, balanceAfter: input.batch.quantity, unitCost: input.batch.unitCost,
    movementDate: input.movementDate, notes: input.notes ?? null, createdByUserId: input.userId,
  });
}

/** Adds (positive) or removes (negative) stock on a locked batch, refusing to go below zero. */
export async function moveBatch(m: EntityManager, batch: StoreBatch, delta: number) {
  const next = batch.quantity + delta;
  if (next < 0) throw new ConflictError(`Insufficient stock in batch ${batch.batchNo ?? batch.id}: available ${batch.quantity}`);
  await m.getRepository(StoreBatch).update({ id: batch.id }, { quantity: next });
  batch.quantity = next;
}

/**
 * Locks every usable batch of an item in a store in FEFO order (earliest expiry first, non-expiring last,
 * then FIFO by receipt) and returns the allocation that covers `quantity`. Expired batches are skipped.
 */
export async function allocateFefo(m: EntityManager, storeId: number, itemId: number, quantity: number, asOf: string, itemLabel: string) {
  const rows: Array<{ id: number }> = await m.query(
    'SELECT id FROM store_batches WHERE store_id = ? AND item_id = ? AND quantity > 0 AND (expiry_date IS NULL OR expiry_date >= ?) ORDER BY expiry_date IS NULL, expiry_date, received_on, id FOR UPDATE',
    [storeId, itemId, asOf],
  );
  const allocations: Array<{ batch: StoreBatch; quantity: number }> = [];
  let remaining = quantity;
  for (const row of rows) {
    if (remaining <= 0) break;
    const batch = await lockBatch(m, Number(row.id));
    const take = Math.min(batch.quantity, remaining);
    if (take > 0) { allocations.push({ batch, quantity: take }); remaining -= take; }
  }
  if (remaining > 0) throw new ConflictError(`Insufficient stock for ${itemLabel}: requested ${quantity}, available ${quantity - remaining}`);
  return allocations;
}

export function assertDateOrder(earlier: string, later: string, message: string) {
  if (later < earlier) throw new ValidationError(message);
}
