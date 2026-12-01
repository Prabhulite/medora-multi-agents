import { AppDataSource } from '../../../config/data-source.js';
import { InsuranceClaim, Invoice, Payment, Refund } from '../../../database/entities/index.js';
import { ConflictError, NotFoundError, ValidationError } from '../../../shared/errors/AppError.js';
import { nextSequenceNumber } from '../../patients/services/number-sequence.service.js';
import { lockCashier } from './billing.service.js';
import type { ReturnInput } from '../validators/billing.validators.js';

const cents = (value: number | string) => Math.round(Number(value) * 100);
const money = (c: number) => (c / 100).toFixed(2);

type ItemRow = { id: number; description: string; quantity: string; unitPrice: string; total: string; returned: string };

/** Bill lines with how much of each can still be returned. */
async function itemsWithReturns(manager: typeof AppDataSource.manager, invoiceId: number): Promise<ItemRow[]> {
  return manager.query(
    `SELECT i.id, i.description, i.quantity, i.unit_price AS unitPrice, i.total, COALESCE(SUM(r.quantity), 0) AS returned
       FROM invoice_items i LEFT JOIN invoice_return_lines r ON r.invoice_item_id = i.id
      WHERE i.invoice_id = ? GROUP BY i.id ORDER BY i.id`, [invoiceId],
  );
}

/**
 * Returns and refunds on a bill (OP, pharmacy or inpatient):
 * the patient gives items back or did not use them → the bill total goes down by those lines, money already paid
 * beyond the new total is refunded, and pharmacy medicines go back to the batch they were sold from.
 */
export const returnsService = {
  /** Finds a bill by its number (as printed) so the return screen can be opened from pharmacy too. */
  async findByNumber(invoiceNumber: string) {
    const invoice = await AppDataSource.getRepository(Invoice).findOne({ where: { invoiceNumber: invoiceNumber.trim() }, relations: { patient: true } });
    if (!invoice) throw new NotFoundError(`No bill numbered ${invoiceNumber.trim()}`);
    const p = invoice.patient;
    return { id: invoice.id, invoiceNumber: invoice.invoiceNumber, patientName: [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' '), patientMrdNumber: p.mrdNumber, total: Number(invoice.total), status: invoice.status, createdAt: invoice.createdAt };
  },
  async returnable(invoiceId: number) {
    const invoice = await AppDataSource.getRepository(Invoice).findOne({ where: { id: invoiceId } });
    if (!invoice) throw new NotFoundError('Invoice not found');
    const items = await itemsWithReturns(AppDataSource.manager, invoiceId);
    const history = await AppDataSource.query(
      `SELECT r.id, r.return_number AS returnNumber, r.amount, r.refunded_amount AS refundedAmount, r.method, r.reason, r.created_at AS createdAt, u.full_name AS createdByName
         FROM invoice_returns r LEFT JOIN users u ON u.id = r.created_by_id WHERE r.invoice_id = ? ORDER BY r.id DESC`, [invoiceId],
    );
    return {
      invoice: { id: invoice.id, invoiceNumber: invoice.invoiceNumber, status: invoice.status, total: Number(invoice.total), paidAmount: Number(invoice.paidAmount), balanceAmount: Number(invoice.balanceAmount) },
      items: items.map((i) => ({ id: Number(i.id), description: i.description, quantity: Number(i.quantity), unitPrice: Number(i.unitPrice), total: Number(i.total), returnedQuantity: Number(i.returned), returnableQuantity: Math.max(0, Number(i.quantity) - Number(i.returned)) })),
      returns: history.map((r: Record<string, unknown>) => ({ ...r, id: Number(r.id), amount: Number(r.amount), refundedAmount: Number(r.refundedAmount) })),
    };
  },

  async returnItems(invoiceId: number, input: ReturnInput, userId: number | null) {
    return AppDataSource.transaction(async (manager) => {
      const invoiceRepo = manager.getRepository(Invoice);
      const invoice = await invoiceRepo.createQueryBuilder('invoice').setLock('pessimistic_write').where('invoice.id = :id', { id: invoiceId }).getOne();
      if (!invoice) throw new NotFoundError('Invoice not found');
      if (invoice.status === 'cancelled') throw new ConflictError('A cancelled bill cannot have returns');
      const items = new Map((await itemsWithReturns(manager, invoiceId)).map((i) => [Number(i.id), i]));
      if (new Set(input.lines.map((l) => l.invoiceItemId)).size !== input.lines.length) throw new ValidationError('A bill line is listed twice');

      const lines = input.lines.map((line) => {
        const item = items.get(line.invoiceItemId);
        if (!item) throw new ValidationError('A selected line is not on this bill. Refresh and try again.');
        const left = Number(item.quantity) - Number(item.returned);
        if (line.quantity > left + 1e-9) throw new ValidationError(`${item.description}: only ${left} can be returned`);
        const amountCents = Math.round(cents(item.unitPrice) * line.quantity);
        return { item, quantity: line.quantity, amountCents };
      });
      const returnCents = lines.reduce((s, l) => s + l.amountCents, 0);
      if (returnCents <= 0) throw new ValidationError('Nothing to return');

      // The bill goes down by the returned lines (discount and tax on the bill stay as they were).
      const subtotalCents = Math.max(0, cents(invoice.subtotal) - returnCents);
      const totalCents = Math.max(0, subtotalCents - cents(invoice.discount) + cents(invoice.tax));
      let paidCents = cents(invoice.paidAmount);
      const refundCents = Math.max(0, paidCents - totalCents);

      const returnNumber = await nextSequenceNumber(manager, 'RET', 'RET', 6);
      const result = await manager.query(
        'INSERT INTO invoice_returns (invoice_id, return_number, amount, refunded_amount, method, reference_number, reason, created_by_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [invoiceId, returnNumber, money(returnCents), money(refundCents), refundCents > 0 ? input.method : null, input.referenceNumber ?? null, input.reason, userId],
      );
      const returnId = Number(result.insertId);

      // Money back: taken from the bill's payments, newest first, never more than each payment still holds.
      if (refundCents > 0) {
        const cashPosting = input.method === 'cash' ? await lockCashier(manager, userId) : null;
        const payments = await manager.getRepository(Payment).find({ where: { invoiceId }, order: { id: 'DESC' } });
        let remaining = refundCents;
        for (const payment of payments) {
          if (remaining <= 0) break;
          if (payment.method === 'insurance' && payment.referenceNumber && await manager.getRepository(InsuranceClaim).exist({ where: { invoiceId, claimNumber: payment.referenceNumber, status: 'settled' } })) continue;
          const already = (await manager.getRepository(Refund).find({ where: { paymentId: payment.id } })).reduce((s, r) => s + cents(r.amount), 0);
          const take = Math.min(remaining, cents(payment.amount) - already);
          if (take <= 0) continue;
          await manager.getRepository(Refund).save(manager.getRepository(Refund).create({ invoiceId, paymentId: payment.id, amount: money(take), method: input.method, referenceNumber: input.referenceNumber ?? null, reason: `${returnNumber}: ${input.reason}`.slice(0, 500), createdById: userId, ...(cashPosting ? { refundedAt: cashPosting.postedAt } : {}) }));
          remaining -= take;
        }
        if (remaining > 0) throw new ConflictError('The payments on this bill cannot cover this refund (for example a settled insurance payment). Nothing was changed.');
        paidCents -= refundCents;
      }

      // Pharmacy lines ("<medicine> · Batch <no>") go back to the batch they were sold from.
      for (const line of lines) {
        const batchNo = line.item.description.match(/ · Batch (.+)$/)?.[1];
        let batchId: number | null = null;
        if (batchNo && Number.isInteger(line.quantity)) {
          const [sold] = await manager.query(
            `SELECT b.id FROM stock_transactions t JOIN inventory_batches b ON b.id = t.batch_id
              WHERE t.type = 'dispense' AND t.reference = ? AND b.batch_number = ? ORDER BY t.id LIMIT 1`, [invoice.invoiceNumber, batchNo],
          );
          if (sold) {
            batchId = Number(sold.id);
            await manager.query('UPDATE inventory_batches SET quantity = quantity + ? WHERE id = ?', [line.quantity, batchId]);
            await manager.query(
              "INSERT INTO stock_transactions (batch_id, type, quantity, reference, notes, created_by_id) VALUES (?, 'adjustment', ?, ?, ?, ?)",
              [batchId, line.quantity, returnNumber, `Returned by patient from bill ${invoice.invoiceNumber}`, userId],
            );
          }
        }
        await manager.query(
          'INSERT INTO invoice_return_lines (return_id, invoice_item_id, description, quantity, unit_price, amount, restocked_batch_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [returnId, Number(line.item.id), line.item.description.slice(0, 255), line.quantity.toFixed(2), Number(line.item.unitPrice).toFixed(2), money(line.amountCents), batchId],
        );
      }

      const balanceCents = totalCents - paidCents;
      invoice.subtotal = money(subtotalCents);
      invoice.total = money(totalCents);
      invoice.paidAmount = money(paidCents);
      invoice.balanceAmount = money(balanceCents);
      invoice.status = balanceCents === 0 ? 'paid' : paidCents === 0 ? 'open' : 'partially_paid';
      await invoiceRepo.save(invoice);

      return {
        returnNumber, invoiceNumber: invoice.invoiceNumber, returnedAmount: returnCents / 100, refundedAmount: refundCents / 100, method: refundCents > 0 ? input.method : null,
        lines: lines.map((l) => ({ description: l.item.description, quantity: l.quantity, amount: l.amountCents / 100 })),
        invoice: { id: invoice.id, total: totalCents / 100, paidAmount: paidCents / 100, balanceAmount: balanceCents / 100, status: invoice.status },
      };
    });
  },
};
