import type { EntityManager } from 'typeorm';
import { AppDataSource } from '../../config/data-source.js';
import { NotFoundError } from '../../shared/errors/AppError.js';
import { cents, dbToday, fromCents, listSettlementRows } from './credit-companies.service.js';
import type { HistoryQuery, ReportQuery, StatementQuery } from './credit-companies.validators.js';

type Raw = Record<string, unknown>;
const num = (v: unknown) => (v == null ? 0 : Number(v));
const PATIENT_NAME = "CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name)";
export const AGING_BUCKETS = ['0_30', '31_60', '61_90', '90_plus'] as const;
type Bucket = (typeof AGING_BUCKETS)[number];
const bucketFor = (age: number): Bucket => (age <= 30 ? '0_30' : age <= 60 ? '31_60' : age <= 90 ? '61_90' : '90_plus');

/**
 * Per-bill position as at a date. Cancelled bills and cancelled settlements are treated as never posted;
 * approved credit notes / write-offs count from their approval date.
 */
async function billsAsOf(manager: EntityManager, asOf: string, companyId?: number) {
  const params: unknown[] = [asOf, asOf, asOf, asOf];
  let filter = '';
  if (companyId) { filter = ' AND b.company_id = ?'; params.push(companyId); }
  const rows: Raw[] = await manager.query(`SELECT b.id, b.bill_number, b.company_id, b.invoice_id, i.invoice_number, ${PATIENT_NAME} AS patient_name, p.mrd_number, b.bill_type,
      DATE_FORMAT(b.bill_date,'%Y-%m-%d') AS bill_date, DATE_FORMAT(b.due_date,'%Y-%m-%d') AS due_date, DATEDIFF(?, b.bill_date) AS age_days, b.amount,
      COALESCE((SELECT SUM(a.amount) FROM credit_settlement_allocations a JOIN credit_settlements s ON s.id = a.settlement_id WHERE a.credit_bill_id = b.id AND s.status = 'active' AND s.received_on <= ?),0) AS settled,
      COALESCE((SELECT SUM(x.amount) FROM credit_adjustments x WHERE x.credit_bill_id = b.id AND x.status = 'approved' AND DATE(x.decided_at) <= ?),0) AS adjusted
    FROM credit_bills b JOIN invoices i ON i.id = b.invoice_id JOIN patients p ON p.id = b.patient_id
    WHERE b.status <> 'cancelled' AND b.bill_date <= ?${filter} ORDER BY b.bill_date, b.id`, params);
  return rows.map((r) => {
    const amount = cents(r.amount as string); const settled = cents(r.settled as string); const adjusted = cents(r.adjusted as string);
    return {
      id: num(r.id), billNumber: r.bill_number as string, companyId: num(r.company_id), invoiceId: num(r.invoice_id), invoiceNumber: r.invoice_number as string,
      patientName: r.patient_name as string, patientMrdNumber: r.mrd_number as string, billType: r.bill_type as string, billDate: r.bill_date as string, dueDate: r.due_date as string,
      ageDays: num(r.age_days), amountCents: amount, settledCents: settled, adjustedCents: adjusted, outstandingCents: amount - settled - adjusted,
    };
  });
}

async function companies(manager: EntityManager, companyId?: number) {
  const rows: Raw[] = await manager.query(`SELECT id, code, name, company_type, credit_limit, credit_days, is_active FROM credit_companies${companyId ? ' WHERE id = ?' : ''} ORDER BY name`, companyId ? [companyId] : []);
  if (companyId && !rows.length) throw new NotFoundError('Credit company not found');
  return rows.map((r) => ({ id: num(r.id), code: r.code as string, name: r.name as string, companyType: r.company_type as string, creditLimit: r.credit_limit == null ? null : num(r.credit_limit), creditDays: num(r.credit_days), isActive: Boolean(num(r.is_active)) }));
}

export const creditCompaniesReportsService = {
  async dues(query: ReportQuery) {
    return AppDataSource.transaction('REPEATABLE READ', async (manager) => {
      const asOf = query.asOf ?? await dbToday(manager);
      const [list, bills] = [await companies(manager, query.companyId), await billsAsOf(manager, asOf, query.companyId)];
      const rows = list.map((c) => {
        const own = bills.filter((b) => b.companyId === c.id);
        const open = own.filter((b) => b.outstandingCents > 0);
        const outstanding = open.reduce((s, b) => s + b.outstandingCents, 0);
        return {
          ...c, billCount: own.length, openBillCount: open.length,
          billed: fromCents(own.reduce((s, b) => s + b.amountCents, 0)), settled: fromCents(own.reduce((s, b) => s + b.settledCents, 0)),
          adjusted: fromCents(own.reduce((s, b) => s + b.adjustedCents, 0)), outstanding: fromCents(outstanding),
          overdue: fromCents(open.filter((b) => b.dueDate < asOf).reduce((s, b) => s + b.outstandingCents, 0)),
          availableCredit: c.creditLimit == null ? null : fromCents(cents(c.creditLimit) - outstanding),
        };
      }).filter((r) => query.companyId || r.billCount > 0 || r.isActive);
      const bills_ = query.companyId ? bills.filter((b) => b.outstandingCents > 0).map(({ amountCents, settledCents, adjustedCents, outstandingCents, ...b }) => ({ ...b, amount: fromCents(amountCents), settled: fromCents(settledCents), adjusted: fromCents(adjustedCents), outstanding: fromCents(outstandingCents), overdue: b.dueDate < asOf })) : [];
      return { asOf, rows, totalOutstanding: rows.reduce((s, r) => s + cents(r.outstanding), 0) / 100, totalOverdue: rows.reduce((s, r) => s + cents(r.overdue), 0) / 100, bills: bills_ };
    });
  },
  async aging(query: ReportQuery) {
    return AppDataSource.transaction('REPEATABLE READ', async (manager) => {
      const asOf = query.asOf ?? await dbToday(manager);
      const list = await companies(manager, query.companyId);
      const open = (await billsAsOf(manager, asOf, query.companyId)).filter((b) => b.outstandingCents > 0);
      const zero = () => Object.fromEntries(AGING_BUCKETS.map((k) => [k, 0])) as Record<Bucket, number>;
      const totals = zero();
      const rows = list.map((c) => {
        const buckets = zero();
        for (const b of open.filter((x) => x.companyId === c.id)) { const k = bucketFor(b.ageDays); buckets[k] += b.outstandingCents; totals[k] += b.outstandingCents; }
        const total = AGING_BUCKETS.reduce((s, k) => s + buckets[k], 0);
        return { companyId: c.id, code: c.code, name: c.name, companyType: c.companyType, ...Object.fromEntries(AGING_BUCKETS.map((k) => [k, fromCents(buckets[k])])) as Record<Bucket, number>, total: fromCents(total) };
      }).filter((r) => r.total > 0 || query.companyId);
      const details = query.companyId ? open.map((b) => ({ id: b.id, billNumber: b.billNumber, invoiceNumber: b.invoiceNumber, patientName: b.patientName, patientMrdNumber: b.patientMrdNumber, billDate: b.billDate, dueDate: b.dueDate, ageDays: b.ageDays, bucket: bucketFor(b.ageDays), outstanding: fromCents(b.outstandingCents) })) : [];
      return { asOf, buckets: AGING_BUCKETS, rows, totals: { ...Object.fromEntries(AGING_BUCKETS.map((k) => [k, fromCents(totals[k])])) as Record<Bucket, number>, total: fromCents(AGING_BUCKETS.reduce((s, k) => s + totals[k], 0)) }, details };
    });
  },
  async statement(query: StatementQuery) {
    return AppDataSource.transaction('REPEATABLE READ', async (manager) => {
      const [company] = await manager.query('SELECT id, code, name, company_type, contact_person, phone, email, address, credit_limit, credit_days FROM credit_companies WHERE id = ?', [query.companyId]);
      if (!company) throw new NotFoundError('Credit company not found');
      const { companyId, from, to } = query;
      const [opening] = await manager.query(`SELECT
          COALESCE((SELECT SUM(amount) FROM credit_bills WHERE company_id = ? AND status <> 'cancelled' AND bill_date < ?),0) AS billed,
          COALESCE((SELECT SUM(amount) FROM credit_settlements WHERE company_id = ? AND status = 'active' AND received_on < ?),0) AS received,
          COALESCE((SELECT SUM(amount) FROM credit_adjustments WHERE company_id = ? AND status = 'approved' AND DATE(decided_at) < ?),0) AS adjusted`,
      [companyId, from, companyId, from, companyId, from]);
      const openingCents = cents(opening.billed) - cents(opening.received) - cents(opening.adjusted);
      const bills: Raw[] = await manager.query(`SELECT b.id, b.bill_number AS ref, DATE_FORMAT(b.bill_date,'%Y-%m-%d') AS d, b.amount, i.invoice_number, ${PATIENT_NAME} AS patient_name, p.mrd_number, b.bill_type
        FROM credit_bills b JOIN invoices i ON i.id = b.invoice_id JOIN patients p ON p.id = b.patient_id WHERE b.company_id = ? AND b.status <> 'cancelled' AND b.bill_date BETWEEN ? AND ?`, [companyId, from, to]);
      const receipts: Raw[] = await manager.query(`SELECT id, receipt_number AS ref, DATE_FORMAT(received_on,'%Y-%m-%d') AS d, amount, method, reference_number FROM credit_settlements WHERE company_id = ? AND status = 'active' AND received_on BETWEEN ? AND ?`, [companyId, from, to]);
      const adjustments: Raw[] = await manager.query(`SELECT x.id, x.adjustment_number AS ref, DATE_FORMAT(x.decided_at,'%Y-%m-%d') AS d, x.amount, x.adjustment_type, b.bill_number FROM credit_adjustments x JOIN credit_bills b ON b.id = x.credit_bill_id
        WHERE x.company_id = ? AND x.status = 'approved' AND DATE(x.decided_at) BETWEEN ? AND ?`, [companyId, from, to]);
      type Entry = { date: string; kind: 'bill' | 'settlement' | 'credit_note' | 'write_off'; sourceId: number; reference: string; description: string; debitCents: number; creditCents: number };
      const entries: Entry[] = [
        ...bills.map((r) => ({ date: r.d as string, kind: 'bill' as const, sourceId: num(r.id), reference: r.ref as string, description: `${String(r.bill_type).toUpperCase()} credit bill · ${r.invoice_number} · ${r.patient_name} (${r.mrd_number})`, debitCents: cents(r.amount as string), creditCents: 0 })),
        ...receipts.map((r) => ({ date: r.d as string, kind: 'settlement' as const, sourceId: num(r.id), reference: r.ref as string, description: `Payment received (${String(r.method).replace('_', ' ')}${r.reference_number ? ` · ${r.reference_number}` : ''})`, debitCents: 0, creditCents: cents(r.amount as string) })),
        ...adjustments.map((r) => ({ date: r.d as string, kind: r.adjustment_type as 'credit_note' | 'write_off', sourceId: num(r.id), reference: r.ref as string, description: `${r.adjustment_type === 'write_off' ? 'Write-off' : 'Credit note'} against ${r.bill_number}`, debitCents: 0, creditCents: cents(r.amount as string) })),
      ];
      const order = { bill: 0, settlement: 1, credit_note: 2, write_off: 3 };
      entries.sort((a, b) => a.date.localeCompare(b.date) || order[a.kind] - order[b.kind] || a.sourceId - b.sourceId);
      let running = openingCents;
      const lines = entries.map((e) => { running += e.debitCents - e.creditCents; return { date: e.date, kind: e.kind, sourceId: e.sourceId, reference: e.reference, description: e.description, debit: fromCents(e.debitCents), credit: fromCents(e.creditCents), balance: fromCents(running) }; });
      return {
        company: { id: num(company.id), code: company.code, name: company.name, companyType: company.company_type, contactPerson: company.contact_person, phone: company.phone, email: company.email, address: company.address, creditLimit: company.credit_limit == null ? null : num(company.credit_limit), creditDays: num(company.credit_days) },
        from, to, openingBalance: fromCents(openingCents), lines,
        totalDebit: fromCents(entries.reduce((s, e) => s + e.debitCents, 0)), totalCredit: fromCents(entries.reduce((s, e) => s + e.creditCents, 0)), closingBalance: fromCents(running),
      };
    });
  },
  async settlementHistory(query: HistoryQuery) {
    const rows = await listSettlementRows({ companyId: query.companyId, from: query.from, to: query.to, status: query.includeCancelled === 'true' ? undefined : 'active' });
    const active = rows.filter((r) => r.status === 'active');
    const byMethod = new Map<string, number>();
    for (const r of active) byMethod.set(r.method, (byMethod.get(r.method) ?? 0) + cents(r.amount));
    return {
      rows, count: active.length, total: fromCents(active.reduce((s, r) => s + cents(r.amount), 0)),
      byMethod: [...byMethod.entries()].map(([method, amount]) => ({ method, amount: fromCents(amount) })),
      pendingChequeTotal: fromCents(active.filter((r) => r.method === 'cheque' && !r.realizedAt).reduce((s, r) => s + cents(r.amount), 0)),
    };
  },
};
