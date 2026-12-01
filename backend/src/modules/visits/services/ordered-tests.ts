import { AppDataSource } from '../../../config/data-source.js';
import { NotFoundError } from '../../../shared/errors/AppError.js';

export interface OrderedTest { kind: 'laboratory' | 'radiology'; orderId: number; orderNumber: string; name: string; price: number; status: string; billed: boolean; billedOn: string | null }

/**
 * Lab tests and scans ordered for the patient during this OP visit (from check-in until the end of that day), with
 * catalogue price and whether an invoice line already names the order number (so it is not billed twice).
 */
export async function orderedTestsForVisit(visitId: number): Promise<OrderedTest[]> {
  const [visit] = await AppDataSource.query('SELECT patient_id AS patientId, visit_at AS visitAt FROM patient_visits WHERE id = ?', [visitId]);
  if (!visit) throw new NotFoundError('Visit not found');
  const rows: Array<Record<string, unknown>> = await AppDataSource.query(
    `SELECT 'laboratory' AS kind, o.id AS orderId, o.order_number AS orderNumber, t.test_name AS name, t.price, o.status
       FROM laboratory_orders o JOIN laboratory_tests t ON t.id = o.test_id
      WHERE o.patient_id = ? AND o.status <> 'cancelled' AND o.ordered_at >= ? AND o.ordered_at < DATE_ADD(DATE(?), INTERVAL 1 DAY)
     UNION ALL
     SELECT 'radiology', o.id, o.order_number, CONCAT(m.modality_name, ': ', o.study_name), m.price, o.status
       FROM radiology_orders o JOIN radiology_modalities m ON m.id = o.modality_id
      WHERE o.patient_id = ? AND o.status <> 'cancelled' AND o.ordered_at >= ? AND o.ordered_at < DATE_ADD(DATE(?), INTERVAL 1 DAY)
     ORDER BY orderNumber`,
    [visit.patientId, visit.visitAt, visit.visitAt, visit.patientId, visit.visitAt, visit.visitAt]);
  const result: OrderedTest[] = [];
  for (const r of rows) {
    // Billed if a line names the order number, or (bills typed by hand) a same-day line names the test.
    const testName = String(r.name).replace(/^[^:]+: /, '');
    const [hit] = await AppDataSource.query(
      `SELECT i.invoice_number AS invoiceNumber FROM invoice_items it JOIN invoices i ON i.id = it.invoice_id
        WHERE i.patient_id = ? AND i.status <> 'cancelled'
          AND (it.description LIKE ? OR (it.description LIKE ? AND i.created_at >= ? AND i.created_at < DATE_ADD(DATE(?), INTERVAL 1 DAY)))
        ORDER BY (it.description LIKE ?) DESC LIMIT 1`,
      [visit.patientId, `%${String(r.orderNumber)}%`, `%${testName}%`, visit.visitAt, visit.visitAt, `%${String(r.orderNumber)}%`]);
    result.push({ kind: r.kind as OrderedTest['kind'], orderId: Number(r.orderId), orderNumber: String(r.orderNumber), name: String(r.name), price: Number(r.price), status: String(r.status), billed: !!hit, billedOn: hit?.invoiceNumber ?? null });
  }
  return result;
}
