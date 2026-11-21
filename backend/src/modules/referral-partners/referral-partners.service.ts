import { In, type EntityManager } from 'typeorm';
import { AppDataSource } from '../../config/data-source.js';
import { LaboratoryTest } from '../../database/entities/LaboratoryTest.js';
import { Patient } from '../../database/entities/Patient.js';
import { ReferralCommissionPayout } from '../../database/entities/ReferralCommissionPayout.js';
import { ReferralPartner } from '../../database/entities/ReferralPartner.js';
import { ReferralPartnerBill } from '../../database/entities/ReferralPartnerBill.js';
import { ReferralPartnerBillLine } from '../../database/entities/ReferralPartnerBillLine.js';
import { ReferralPartnerLedgerEntry, type ReferralLedgerEntryType } from '../../database/entities/ReferralPartnerLedgerEntry.js';
import { ReferralPartnerReceipt, type ReferralReceiptKind } from '../../database/entities/ReferralPartnerReceipt.js';
import { ReferralReferenceBook } from '../../database/entities/ReferralReferenceBook.js';
import { ServiceMaster } from '../../database/entities/ServiceMaster.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import { nextSequenceNumber } from '../patients/services/number-sequence.service.js';
import type {
  BillInput, BillListQuery, DepositInput, NoteInput, PartnerInput, PartnerUpdate, PaymentToPartnerInput, PayoutInput,
  ReceiptListQuery, ReferenceBookInput, RefundInput,
} from './referral-partners.validators.js';

const cents = (value: number | string) => Math.round(Number(value) * 100);
const amount = (c: number) => (c / 100).toFixed(2);
const num = (value: string | number | null | undefined) => (value == null ? 0 : Number(value));
const isDup = (error: unknown) => (error as { code?: string }).code === 'ER_DUP_ENTRY'
  || (error as { driverError?: { code?: string } }).driverError?.code === 'ER_DUP_ENTRY';
const like = (s: string) => `%${s.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

const SEQ: Record<ReferralReceiptKind | 'bill' | 'payout', [string, string]> = {
  bill: ['REFP_BILL', 'RPB'], payout: ['REFP_COMM', 'RPC'], deposit: ['REFP_DEP', 'RPD'],
  credit_note: ['REFP_CN', 'RPCN'], debit_note: ['REFP_DN', 'RPDN'], payment_to_partner: ['REFP_PAY', 'RPP'],
};
const nextNumber = (manager: EntityManager, key: keyof typeof SEQ) => nextSequenceNumber(manager, SEQ[key][0], SEQ[key][1], 6);

async function today(manager: EntityManager): Promise<string> {
  const [row] = await manager.query("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS d");
  return row.d as string;
}
async function balanceCents(manager: EntityManager, partnerId: number, beforeDate?: string): Promise<number> {
  const params: unknown[] = [partnerId];
  let sql = 'SELECT COALESCE(SUM(debit - credit), 0) AS balance FROM referral_partner_ledger WHERE partner_id = ?';
  if (beforeDate) { sql += ' AND entry_date < ?'; params.push(beforeDate); }
  const [row] = await manager.query(sql, params);
  return cents(row.balance);
}
async function lockPartner(manager: EntityManager, partnerId: number): Promise<ReferralPartner> {
  const partner = await manager.getRepository(ReferralPartner).createQueryBuilder('p').setLock('pessimistic_write').where('p.id = :partnerId', { partnerId }).getOne();
  if (!partner) throw new NotFoundError('Referral partner not found');
  return partner;
}
async function post(manager: EntityManager, entry: { partnerId: number; entryType: ReferralLedgerEntryType; entryDate: string; debit?: number; credit?: number; billId?: number | null; receiptId?: number | null; payoutId?: number | null; documentNumber: string; description: string; userId: number | null }) {
  const repo = manager.getRepository(ReferralPartnerLedgerEntry);
  await repo.save(repo.create({
    partnerId: entry.partnerId, entryType: entry.entryType, entryDate: entry.entryDate, debit: amount(entry.debit ?? 0), credit: amount(entry.credit ?? 0),
    billId: entry.billId ?? null, receiptId: entry.receiptId ?? null, payoutId: entry.payoutId ?? null, documentNumber: entry.documentNumber,
    description: entry.description.slice(0, 255), createdByUserId: entry.userId,
  }));
}

const serializePartner = (p: ReferralPartner, balance?: number) => {
  const out = { ...p, creditLimit: num(p.creditLimit), commissionPercent: num(p.commissionPercent) };
  if (balance === undefined) return out;
  return { ...out, balance: balance / 100, availableCredit: (cents(p.creditLimit) - balance) / 100 };
};
const serializeBill = (b: ReferralPartnerBill) => ({ ...b, grossTotal: num(b.grossTotal), commissionPercent: num(b.commissionPercent), commissionAmount: num(b.commissionAmount), refundedAmount: num(b.refundedAmount), netTotal: num(b.grossTotal) - num(b.refundedAmount) });
const serializeLine = (l: ReferralPartnerBillLine) => ({ ...l, unitPrice: num(l.unitPrice), lineTotal: num(l.lineTotal) });
const serializeReceipt = (r: ReferralPartnerReceipt) => ({ ...r, amount: num(r.amount) });
const serializePayout = (p: ReferralCommissionPayout) => ({ ...p, amount: num(p.amount) });

async function partnerSummaries(ids: number[]) {
  if (!ids.length) return new Map<number, { id: number; code: string; name: string; partnerType: string }>();
  const partners = await AppDataSource.getRepository(ReferralPartner).find({ where: { id: In(ids) }, select: { id: true, code: true, name: true, partnerType: true } });
  return new Map(partners.map((p) => [p.id, { id: p.id, code: p.code, name: p.name, partnerType: p.partnerType }]));
}

async function getBillDetail(manager: EntityManager, billId: number) {
  const bill = await manager.getRepository(ReferralPartnerBill).findOneBy({ id: billId });
  if (!bill) throw new NotFoundError('Partner bill not found');
  const [lines, partner, book] = await Promise.all([
    manager.getRepository(ReferralPartnerBillLine).find({ where: { billId }, order: { id: 'ASC' } }),
    manager.getRepository(ReferralPartner).findOneBy({ id: bill.partnerId }),
    bill.referenceBookId ? manager.getRepository(ReferralReferenceBook).findOneBy({ id: bill.referenceBookId }) : Promise.resolve(null),
  ]);
  return {
    ...serializeBill(bill), lines: lines.map(serializeLine),
    partner: partner ? { id: partner.id, code: partner.code, name: partner.name, partnerType: partner.partnerType, phone: partner.phone, address: partner.address } : null,
    referenceBookNumber: book?.bookNumber ?? null,
  };
}

export const referralPartnersService = {
  // ---------- Catalogue (services + laboratory tests with current prices) ----------
  async catalog(search?: string) {
    const term = search ? like(search) : null;
    const services = AppDataSource.getRepository(ServiceMaster).createQueryBuilder('s').where('s.isActive = :active', { active: true });
    const tests = AppDataSource.getRepository(LaboratoryTest).createQueryBuilder('t').where('t.isActive = :active', { active: true });
    if (term) {
      services.andWhere('(s.serviceName LIKE :term OR s.serviceCode LIKE :term)', { term });
      tests.andWhere('(t.testName LIKE :term OR t.testCode LIKE :term)', { term });
    }
    const [svc, lab] = await Promise.all([services.orderBy('s.serviceName', 'ASC').take(100).getMany(), tests.orderBy('t.testName', 'ASC').take(100).getMany()]);
    return [
      ...svc.map((s) => ({ lineType: 'service' as const, id: s.id, code: s.serviceCode, name: s.serviceName, price: num(s.defaultPrice) })),
      ...lab.map((t) => ({ lineType: 'lab_test' as const, id: t.id, code: t.testCode, name: t.testName, price: num(t.price) })),
    ];
  },

  // ---------- Partners ----------
  async listPartners(query: { search?: string; type?: string; active?: string }) {
    const qb = AppDataSource.getRepository(ReferralPartner).createQueryBuilder('p');
    if (query.search) qb.andWhere('(p.name LIKE :term OR p.code LIKE :term OR p.phone LIKE :term)', { term: like(query.search) });
    if (query.type) qb.andWhere('p.partnerType = :type', { type: query.type });
    if (query.active) qb.andWhere('p.isActive = :active', { active: query.active === 'true' });
    const partners = await qb.orderBy('p.name', 'ASC').take(500).getMany();
    if (!partners.length) return [];
    const rows: { partner_id: number; balance: string }[] = await AppDataSource.query(
      'SELECT partner_id, COALESCE(SUM(debit - credit), 0) AS balance FROM referral_partner_ledger WHERE partner_id IN (?) GROUP BY partner_id', [partners.map((p) => p.id)]);
    const balances = new Map(rows.map((r) => [Number(r.partner_id), cents(r.balance)]));
    return partners.map((p) => serializePartner(p, balances.get(p.id) ?? 0));
  },
  async getPartner(id: number) {
    const partner = await AppDataSource.getRepository(ReferralPartner).findOneBy({ id });
    if (!partner) throw new NotFoundError('Referral partner not found');
    const balance = await balanceCents(AppDataSource.manager, id);
    const [due] = await AppDataSource.query(
      "SELECT COALESCE(SUM(commission_amount), 0) AS due, COUNT(*) AS bills FROM referral_partner_bills WHERE partner_id = ? AND status <> 'cancelled' AND payout_id IS NULL AND commission_amount > 0", [id]);
    return { ...serializePartner(partner, balance), commissionDue: num(due.due), commissionDueBills: Number(due.bills) };
  },
  async createPartner(input: PartnerInput, userId: number) {
    const repo = AppDataSource.getRepository(ReferralPartner);
    if (await repo.findOneBy({ code: input.code })) throw new ConflictError('Partner code already exists');
    try {
      const saved = await repo.save(repo.create({
        partnerType: input.partnerType, code: input.code, name: input.name, contactPerson: input.contactPerson || null, phone: input.phone || null,
        email: input.email || null, address: input.address || null, creditLimit: input.creditLimit.toFixed(2), commissionPercent: input.commissionPercent.toFixed(2),
        isActive: true, notes: input.notes || null, createdByUserId: userId,
      }));
      return serializePartner(saved, 0);
    } catch (error) { if (isDup(error)) throw new ConflictError('Partner code already exists'); throw error; }
  },
  async updatePartner(id: number, input: PartnerUpdate) {
    return AppDataSource.transaction(async (manager) => {
      const partner = await lockPartner(manager, id);
      if (input.name !== undefined) partner.name = input.name;
      if (input.contactPerson !== undefined) partner.contactPerson = input.contactPerson || null;
      if (input.phone !== undefined) partner.phone = input.phone || null;
      if (input.email !== undefined) partner.email = input.email || null;
      if (input.address !== undefined) partner.address = input.address || null;
      if (input.notes !== undefined) partner.notes = input.notes || null;
      if (input.commissionPercent !== undefined) partner.commissionPercent = input.commissionPercent.toFixed(2);
      if (input.isActive !== undefined) partner.isActive = input.isActive;
      const saved = await manager.getRepository(ReferralPartner).save(partner);
      return serializePartner(saved, await balanceCents(manager, id));
    });
  },
  async updateCreditLimit(id: number, creditLimit: number) {
    return AppDataSource.transaction(async (manager) => {
      const partner = await lockPartner(manager, id);
      partner.creditLimit = creditLimit.toFixed(2);
      const saved = await manager.getRepository(ReferralPartner).save(partner);
      return serializePartner(saved, await balanceCents(manager, id));
    });
  },

  // ---------- Reference books ----------
  async listBooks(query: { partnerId?: number; status?: string }) {
    const qb = AppDataSource.getRepository(ReferralReferenceBook).createQueryBuilder('b');
    if (query.partnerId) qb.andWhere('b.partnerId = :partnerId', { partnerId: query.partnerId });
    if (query.status) qb.andWhere('b.status = :status', { status: query.status });
    const books = await qb.orderBy('b.createdAt', 'DESC').take(500).getMany();
    if (!books.length) return [];
    const used: { reference_book_id: number; used: string }[] = await AppDataSource.query(
      'SELECT reference_book_id, COUNT(*) AS used FROM referral_partner_bills WHERE reference_book_id IN (?) GROUP BY reference_book_id', [books.map((b) => b.id)]);
    const usedMap = new Map(used.map((u) => [Number(u.reference_book_id), Number(u.used)]));
    const partners = await partnerSummaries([...new Set(books.map((b) => b.partnerId))]);
    return books.map((b) => {
      const leaves = b.endNumber - b.startNumber + 1; const usedCount = usedMap.get(b.id) ?? 0;
      return { ...b, partner: partners.get(b.partnerId) ?? null, leaves, usedCount, unusedCount: leaves - usedCount };
    });
  },
  async getBook(id: number) {
    const book = await AppDataSource.getRepository(ReferralReferenceBook).findOneBy({ id });
    if (!book) throw new NotFoundError('Reference book not found');
    const bills = await AppDataSource.getRepository(ReferralPartnerBill).find({ where: { referenceBookId: id }, select: { id: true, billNumber: true, referenceNumber: true, status: true, patientName: true, billDate: true }, order: { referenceNumber: 'ASC' } });
    const usedSet = new Set(bills.map((b) => b.referenceNumber));
    const unusedNumbers: number[] = [];
    for (let n = book.startNumber; n <= book.endNumber; n += 1) if (!usedSet.has(n)) unusedNumbers.push(n);
    const partners = await partnerSummaries([book.partnerId]);
    return { ...book, partner: partners.get(book.partnerId) ?? null, leaves: book.endNumber - book.startNumber + 1, usedCount: bills.length, unusedCount: unusedNumbers.length, used: bills, unusedNumbers };
  },
  async createBook(input: ReferenceBookInput, userId: number) {
    try {
      return await AppDataSource.transaction(async (manager) => {
        const partner = await lockPartner(manager, input.partnerId);
        if (!partner.isActive) throw new ConflictError('Cannot issue a reference book to an inactive partner');
        const repo = manager.getRepository(ReferralReferenceBook);
        if (await repo.findOneBy({ partnerId: input.partnerId, bookNumber: input.bookNumber })) throw new ConflictError('This book number is already issued to the partner');
        const overlap = await repo.createQueryBuilder('b').where('b.partnerId = :partnerId', { partnerId: input.partnerId }).andWhere("b.status = 'active'")
          .andWhere('b.startNumber <= :end AND b.endNumber >= :start', { start: input.startNumber, end: input.endNumber }).getOne();
        if (overlap) throw new ConflictError(`Reference range overlaps active book ${overlap.bookNumber}`);
        const saved = await repo.save(repo.create({ partnerId: input.partnerId, bookNumber: input.bookNumber, startNumber: input.startNumber, endNumber: input.endNumber, issuedOn: input.issuedOn ?? await today(manager), status: 'active', notes: input.notes || null, createdByUserId: userId }));
        return { ...saved, leaves: saved.endNumber - saved.startNumber + 1, usedCount: 0, unusedCount: saved.endNumber - saved.startNumber + 1 };
      });
    } catch (error) { if (isDup(error)) throw new ConflictError('This book number is already issued to the partner'); throw error; }
  },
  async setBookStatus(id: number, status: 'active' | 'closed' | 'cancelled') {
    const repo = AppDataSource.getRepository(ReferralReferenceBook);
    const book = await repo.findOneBy({ id });
    if (!book) throw new NotFoundError('Reference book not found');
    if (book.status === 'cancelled' && status !== 'cancelled') throw new ConflictError('A cancelled reference book cannot be reopened');
    if (status === 'cancelled' && await AppDataSource.getRepository(ReferralPartnerBill).exist({ where: { referenceBookId: id } })) throw new ConflictError('Books with used reference numbers can be closed but not cancelled');
    book.status = status;
    return repo.save(book);
  },

  // ---------- Bills ----------
  async listBills(query: BillListQuery) {
    const qb = AppDataSource.getRepository(ReferralPartnerBill).createQueryBuilder('b');
    if (query.partnerId) qb.andWhere('b.partnerId = :partnerId', { partnerId: query.partnerId });
    if (query.status) qb.andWhere('b.status = :status', { status: query.status });
    if (query.from) qb.andWhere('b.billDate >= :from', { from: query.from });
    if (query.to) qb.andWhere('b.billDate <= :to', { to: query.to });
    if (query.search) qb.andWhere('(b.billNumber LIKE :term OR b.patientName LIKE :term OR b.patientPhone LIKE :term)', { term: like(query.search) });
    const bills = await qb.orderBy('b.id', 'DESC').take(500).getMany();
    const partners = await partnerSummaries([...new Set(bills.map((b) => b.partnerId))]);
    return bills.map((b) => ({ ...serializeBill(b), partner: partners.get(b.partnerId) ?? null }));
  },
  getBill(id: number) { return getBillDetail(AppDataSource.manager, id); },
  async createBill(input: BillInput, userId: number) {
    try {
      return await AppDataSource.transaction(async (manager) => {
        const partner = await lockPartner(manager, input.partnerId);
        if (!partner.isActive) throw new ConflictError('Partner is inactive and cannot raise bills');
        let book: ReferralReferenceBook | null = null;
        if (input.referenceBookId != null && input.referenceNumber != null) {
          book = await manager.getRepository(ReferralReferenceBook).createQueryBuilder('b').setLock('pessimistic_write').where('b.id = :id', { id: input.referenceBookId }).getOne();
          if (!book || book.partnerId !== partner.id) throw new ValidationError('Reference book is not issued to this partner');
          if (book.status !== 'active') throw new ConflictError(`Reference book ${book.bookNumber} is ${book.status}`);
          if (input.referenceNumber < book.startNumber || input.referenceNumber > book.endNumber) throw new ValidationError(`Reference number must be between ${book.startNumber} and ${book.endNumber}`);
          if (await manager.getRepository(ReferralPartnerBill).exist({ where: { referenceBookId: book.id, referenceNumber: input.referenceNumber } })) throw new ConflictError('Reference number has already been used');
        } else if (partner.partnerType !== 'online_agent') {
          throw new ValidationError('A reference number from an issued book is required for collecting centre and agency bills');
        }
        let patientName = input.patientName?.trim() || '';
        if (input.patientId) {
          const patient = await manager.getRepository(Patient).findOneBy({ id: input.patientId });
          if (!patient) throw new ValidationError('Patient not found');
          patientName = [patient.title, patient.firstName, patient.middleName, patient.lastName].filter(Boolean).join(' ');
        }
        const serviceIds = [...new Set(input.lines.filter((l) => l.lineType === 'service').map((l) => l.serviceId!))];
        const testIds = [...new Set(input.lines.filter((l) => l.lineType === 'lab_test').map((l) => l.labTestId!))];
        const services = new Map((serviceIds.length ? await manager.getRepository(ServiceMaster).findBy({ id: In(serviceIds), isActive: true }) : []).map((s) => [s.id, s]));
        const tests = new Map((testIds.length ? await manager.getRepository(LaboratoryTest).findBy({ id: In(testIds), isActive: true }) : []).map((t) => [t.id, t]));
        const lines = input.lines.map((line) => {
          if (line.lineType === 'service') {
            const s = services.get(line.serviceId!); if (!s) throw new ValidationError(`Service ${line.serviceId} is invalid or inactive`);
            return { lineType: line.lineType, serviceId: s.id, labTestId: null, itemCode: s.serviceCode, description: s.serviceName.slice(0, 180), quantity: line.quantity, unit: cents(s.defaultPrice) };
          }
          if (line.lineType === 'lab_test') {
            const t = tests.get(line.labTestId!); if (!t) throw new ValidationError(`Laboratory test ${line.labTestId} is invalid or inactive`);
            return { lineType: line.lineType, serviceId: null, labTestId: t.id, itemCode: t.testCode, description: t.testName.slice(0, 180), quantity: line.quantity, unit: cents(t.price) };
          }
          return { lineType: line.lineType, serviceId: null, labTestId: null, itemCode: null, description: line.description!, quantity: line.quantity, unit: cents(line.unitPrice!) };
        });
        const gross = lines.reduce((sum, l) => sum + l.unit * l.quantity, 0);
        if (gross <= 0) throw new ValidationError('Bill total must be greater than zero');
        const commission = Math.round((gross * cents(partner.commissionPercent)) / 10000);
        const balance = await balanceCents(manager, partner.id);
        const limit = cents(partner.creditLimit);
        if (balance + gross > limit) {
          throw new ConflictError(`Bill exceeds the partner credit limit (balance ${amount(balance)}, limit ${amount(limit)}, bill ${amount(gross)})`, { balance: balance / 100, creditLimit: limit / 100, billTotal: gross / 100, availableCredit: (limit - balance) / 100 });
        }
        const billDate = await today(manager);
        const billRepo = manager.getRepository(ReferralPartnerBill);
        const bill = await billRepo.save(billRepo.create({
          billNumber: await nextNumber(manager, 'bill'), partnerId: partner.id, referenceBookId: book?.id ?? null, referenceNumber: book ? input.referenceNumber! : null,
          patientId: input.patientId ?? null, patientName: patientName.slice(0, 160), patientPhone: input.patientPhone || null, referringDoctor: input.referringDoctor || null,
          billDate, grossTotal: amount(gross), commissionPercent: partner.commissionPercent, commissionAmount: amount(commission), refundedAmount: '0.00',
          status: 'active', payoutId: null, notes: input.notes || null, createdByUserId: userId,
        }));
        const lineRepo = manager.getRepository(ReferralPartnerBillLine);
        await lineRepo.save(lines.map((l) => lineRepo.create({ billId: bill.id, lineType: l.lineType, serviceId: l.serviceId, labTestId: l.labTestId, itemCode: l.itemCode, description: l.description, quantity: l.quantity, unitPrice: amount(l.unit), lineTotal: amount(l.unit * l.quantity), refunded: false })));
        await post(manager, { partnerId: partner.id, entryType: 'bill', entryDate: billDate, debit: gross, billId: bill.id, documentNumber: bill.billNumber, description: `Bill for ${bill.patientName}`, userId });
        if (book) {
          const usedCount = await billRepo.count({ where: { referenceBookId: book.id } });
          if (usedCount >= book.endNumber - book.startNumber + 1) { book.status = 'closed'; await manager.getRepository(ReferralReferenceBook).save(book); }
        }
        return getBillDetail(manager, bill.id);
      });
    } catch (error) { if (isDup(error)) throw new ConflictError('Reference number has already been used'); throw error; }
  },
  async cancelBill(id: number, reason: string, userId: number) {
    const existing = await AppDataSource.getRepository(ReferralPartnerBill).findOneBy({ id });
    if (!existing) throw new NotFoundError('Partner bill not found');
    return AppDataSource.transaction(async (manager) => {
      await lockPartner(manager, existing.partnerId);
      const bill = await manager.getRepository(ReferralPartnerBill).createQueryBuilder('b').setLock('pessimistic_write').where('b.id = :id', { id }).getOne();
      if (!bill) throw new NotFoundError('Partner bill not found');
      if (bill.status !== 'active') throw new ConflictError(`Bill is already ${bill.status}`);
      if (bill.payoutId) throw new ConflictError('Commission on this bill has already been paid out; raise a debit note instead');
      const reversal = cents(bill.grossTotal) - cents(bill.refundedAmount);
      const date = await today(manager);
      bill.status = 'cancelled'; bill.cancelReason = reason; bill.cancelledAt = new Date(); bill.cancelledByUserId = userId; bill.commissionAmount = '0.00';
      await manager.getRepository(ReferralPartnerBill).save(bill);
      if (reversal > 0) await post(manager, { partnerId: bill.partnerId, entryType: 'cancellation', entryDate: date, credit: reversal, billId: bill.id, documentNumber: bill.billNumber, description: `Bill cancelled: ${reason}`, userId });
      return getBillDetail(manager, bill.id);
    });
  },
  async refundBill(id: number, input: RefundInput, userId: number) {
    const existing = await AppDataSource.getRepository(ReferralPartnerBill).findOneBy({ id });
    if (!existing) throw new NotFoundError('Partner bill not found');
    return AppDataSource.transaction(async (manager) => {
      await lockPartner(manager, existing.partnerId);
      const bill = await manager.getRepository(ReferralPartnerBill).createQueryBuilder('b').setLock('pessimistic_write').where('b.id = :id', { id }).getOne();
      if (!bill) throw new NotFoundError('Partner bill not found');
      if (bill.status !== 'active') throw new ConflictError(`Bill is ${bill.status} and cannot be refunded`);
      if (bill.payoutId) throw new ConflictError('Commission on this bill has already been paid out; raise a credit note instead');
      const lineRepo = manager.getRepository(ReferralPartnerBillLine);
      const all = await lineRepo.find({ where: { billId: id } });
      const ids = [...new Set(input.lineIds)];
      const selected = all.filter((l) => ids.includes(l.id));
      if (selected.length !== ids.length) throw new ValidationError('One or more lines do not belong to this bill');
      if (selected.some((l) => l.refunded)) throw new ConflictError('One or more lines have already been refunded');
      const refund = selected.reduce((sum, l) => sum + cents(l.lineTotal), 0);
      const now = new Date();
      for (const line of selected) { line.refunded = true; line.refundReason = input.reason; line.refundedAt = now; line.refundedByUserId = userId; }
      await lineRepo.save(selected);
      const refunded = cents(bill.refundedAmount) + refund;
      bill.refundedAmount = amount(refunded);
      bill.commissionAmount = amount(Math.round(((cents(bill.grossTotal) - refunded) * cents(bill.commissionPercent)) / 10000));
      if (all.every((l) => l.refunded || ids.includes(l.id))) bill.status = 'refunded';
      await manager.getRepository(ReferralPartnerBill).save(bill);
      if (refund > 0) await post(manager, { partnerId: bill.partnerId, entryType: 'refund', entryDate: await today(manager), credit: refund, billId: bill.id, documentNumber: bill.billNumber, description: `Refund of ${selected.length} line(s): ${input.reason}`, userId });
      return getBillDetail(manager, bill.id);
    });
  },

  // ---------- Deposits, notes and payments to partner ----------
  async listReceipts(query: ReceiptListQuery) {
    const qb = AppDataSource.getRepository(ReferralPartnerReceipt).createQueryBuilder('r');
    if (query.partnerId) qb.andWhere('r.partnerId = :partnerId', { partnerId: query.partnerId });
    if (query.kind) qb.andWhere('r.kind = :kind', { kind: query.kind });
    if (query.status) qb.andWhere('r.status = :status', { status: query.status });
    if (query.from) qb.andWhere('r.receiptDate >= :from', { from: query.from });
    if (query.to) qb.andWhere('r.receiptDate <= :to', { to: query.to });
    const rows = await qb.orderBy('r.id', 'DESC').take(500).getMany();
    const partners = await partnerSummaries([...new Set(rows.map((r) => r.partnerId))]);
    return rows.map((r) => ({ ...serializeReceipt(r), partner: partners.get(r.partnerId) ?? null }));
  },
  async getReceipt(id: number) {
    const receipt = await AppDataSource.getRepository(ReferralPartnerReceipt).findOneBy({ id });
    if (!receipt) throw new NotFoundError('Receipt not found');
    const partner = await AppDataSource.getRepository(ReferralPartner).findOneBy({ id: receipt.partnerId });
    return { ...serializeReceipt(receipt), partner: partner ? { id: partner.id, code: partner.code, name: partner.name, partnerType: partner.partnerType, phone: partner.phone, address: partner.address } : null };
  },
  async createReceipt(kind: ReferralReceiptKind, input: DepositInput | NoteInput | PaymentToPartnerInput, userId: number) {
    return AppDataSource.transaction(async (manager) => {
      const partner = await lockPartner(manager, input.partnerId);
      const value = cents(input.amount);
      if (kind === 'payment_to_partner') {
        const balance = await balanceCents(manager, partner.id);
        if (value > -balance) throw new ConflictError(`Payment exceeds the partner's credit balance (available ${amount(Math.max(0, -balance))})`);
      }
      const date = await today(manager);
      const repo = manager.getRepository(ReferralPartnerReceipt);
      const receipt = await repo.save(repo.create({
        receiptNumber: await nextNumber(manager, kind), partnerId: partner.id, kind, receiptDate: date, amount: amount(value),
        paymentMethod: 'paymentMethod' in input ? input.paymentMethod : null, reference: input.reference || null, reason: input.reason || null, status: 'active', createdByUserId: userId,
      }));
      const isDebit = kind === 'debit_note' || kind === 'payment_to_partner';
      const label = { deposit: 'Deposit received', credit_note: 'Credit note', debit_note: 'Debit note', payment_to_partner: 'Payment to partner' }[kind];
      await post(manager, { partnerId: partner.id, entryType: kind, entryDate: date, debit: isDebit ? value : 0, credit: isDebit ? 0 : value, receiptId: receipt.id, documentNumber: receipt.receiptNumber, description: receipt.reason ? `${label}: ${receipt.reason}` : label, userId });
      return { ...serializeReceipt(receipt), partner: { id: partner.id, code: partner.code, name: partner.name, partnerType: partner.partnerType } };
    });
  },
  async cancelReceipt(id: number, reason: string, userId: number) {
    const existing = await AppDataSource.getRepository(ReferralPartnerReceipt).findOneBy({ id });
    if (!existing) throw new NotFoundError('Receipt not found');
    return AppDataSource.transaction(async (manager) => {
      await lockPartner(manager, existing.partnerId);
      const repo = manager.getRepository(ReferralPartnerReceipt);
      const receipt = await repo.createQueryBuilder('r').setLock('pessimistic_write').where('r.id = :id', { id }).getOne();
      if (!receipt) throw new NotFoundError('Receipt not found');
      if (receipt.status !== 'active') throw new ConflictError('Receipt is already cancelled');
      const value = cents(receipt.amount);
      const wasDebit = receipt.kind === 'debit_note' || receipt.kind === 'payment_to_partner';
      receipt.status = 'cancelled'; receipt.cancelReason = reason; receipt.cancelledAt = new Date(); receipt.cancelledByUserId = userId;
      await repo.save(receipt);
      await post(manager, { partnerId: receipt.partnerId, entryType: 'cancellation', entryDate: await today(manager), debit: wasDebit ? 0 : value, credit: wasDebit ? value : 0, receiptId: receipt.id, documentNumber: receipt.receiptNumber, description: `${receipt.kind.replace(/_/g, ' ')} cancelled: ${reason}`, userId });
      return serializeReceipt(receipt);
    });
  },

  // ---------- Commission payouts ----------
  async listPayouts(partnerId?: number) {
    const rows = await AppDataSource.getRepository(ReferralCommissionPayout).find({ where: partnerId ? { partnerId } : {}, order: { id: 'DESC' }, take: 500 });
    const partners = await partnerSummaries([...new Set(rows.map((r) => r.partnerId))]);
    return rows.map((r) => ({ ...serializePayout(r), partner: partners.get(r.partnerId) ?? null }));
  },
  async createPayout(input: PayoutInput, userId: number) {
    return AppDataSource.transaction(async (manager) => {
      const partner = await lockPartner(manager, input.partnerId);
      const date = await today(manager);
      const periodTo = input.periodTo ?? date;
      if (periodTo > date) throw new ValidationError('Payout period cannot end in the future');
      const bills = await manager.getRepository(ReferralPartnerBill).createQueryBuilder('b').setLock('pessimistic_write')
        .where('b.partnerId = :partnerId', { partnerId: partner.id }).andWhere("b.status <> 'cancelled'").andWhere('b.payoutId IS NULL')
        .andWhere('b.commissionAmount > 0').andWhere('b.billDate <= :periodTo', { periodTo }).getMany();
      if (!bills.length) throw new ConflictError('No unpaid commission is due for this partner');
      const total = bills.reduce((sum, b) => sum + cents(b.commissionAmount), 0);
      const repo = manager.getRepository(ReferralCommissionPayout);
      const payout = await repo.save(repo.create({ payoutNumber: await nextNumber(manager, 'payout'), partnerId: partner.id, payoutDate: date, periodTo, amount: amount(total), billCount: bills.length, settlementMode: input.settlementMode, reference: input.reference || null, notes: input.notes || null, createdByUserId: userId }));
      await manager.getRepository(ReferralPartnerBill).update({ id: In(bills.map((b) => b.id)) }, { payoutId: payout.id });
      await post(manager, { partnerId: partner.id, entryType: 'commission', entryDate: date, credit: total, payoutId: payout.id, documentNumber: payout.payoutNumber, description: `Commission earned on ${bills.length} bill(s) up to ${periodTo}`, userId });
      if (input.settlementMode !== 'adjust_balance') {
        await post(manager, { partnerId: partner.id, entryType: 'payment_to_partner', entryDate: date, debit: total, payoutId: payout.id, documentNumber: payout.payoutNumber, description: `Commission paid by ${input.settlementMode.replace('_', ' ')}`, userId });
      }
      return { ...serializePayout(payout), partner: { id: partner.id, code: partner.code, name: partner.name, partnerType: partner.partnerType }, balance: (await balanceCents(manager, partner.id)) / 100 };
    });
  },

  // ---------- Reports ----------
  async statement(partnerId: number, from?: string, to?: string) {
    const partner = await AppDataSource.getRepository(ReferralPartner).findOneBy({ id: partnerId });
    if (!partner) throw new NotFoundError('Referral partner not found');
    const opening = from ? await balanceCents(AppDataSource.manager, partnerId, from) : 0;
    const qb = AppDataSource.getRepository(ReferralPartnerLedgerEntry).createQueryBuilder('l').where('l.partnerId = :partnerId', { partnerId });
    if (from) qb.andWhere('l.entryDate >= :from', { from });
    if (to) qb.andWhere('l.entryDate <= :to', { to });
    const entries = await qb.orderBy('l.entryDate', 'ASC').addOrderBy('l.id', 'ASC').take(5000).getMany();
    let running = opening; let debit = 0; let credit = 0;
    const rows = entries.map((e) => {
      const d = cents(e.debit); const c = cents(e.credit); running += d - c; debit += d; credit += c;
      return { id: e.id, entryDate: e.entryDate, entryType: e.entryType, documentNumber: e.documentNumber, description: e.description, billId: e.billId, receiptId: e.receiptId, payoutId: e.payoutId, debit: d / 100, credit: c / 100, balance: running / 100 };
    });
    return { partner: serializePartner(partner), from: from ?? null, to: to ?? null, openingBalance: opening / 100, totalDebit: debit / 100, totalCredit: credit / 100, closingBalance: running / 100, entries: rows };
  },
  async outstanding(type?: string, onlyOutstanding?: boolean) {
    const params: unknown[] = [];
    let sql = `SELECT p.id, p.code, p.name, p.partner_type AS partnerType, p.is_active AS isActive, p.credit_limit AS creditLimit, p.commission_percent AS commissionPercent,
      COALESCE((SELECT SUM(l.debit - l.credit) FROM referral_partner_ledger l WHERE l.partner_id = p.id), 0) AS balance,
      (SELECT DATE_FORMAT(MAX(l.entry_date), '%Y-%m-%d') FROM referral_partner_ledger l WHERE l.partner_id = p.id) AS lastActivity
      FROM referral_partners p WHERE 1 = 1`;
    if (type) { sql += ' AND p.partner_type = ?'; params.push(type); }
    sql += ' ORDER BY balance DESC, p.name ASC LIMIT 500';
    const rows: Record<string, unknown>[] = await AppDataSource.query(sql, params);
    return rows.map((r) => ({
      id: Number(r.id), code: r.code, name: r.name, partnerType: r.partnerType, isActive: Boolean(Number(r.isActive)),
      creditLimit: num(r.creditLimit as string), commissionPercent: num(r.commissionPercent as string), balance: num(r.balance as string),
      availableCredit: (cents(r.creditLimit as string) - cents(r.balance as string)) / 100,
      lastActivity: (r.lastActivity as string | null) ?? null,
    })).filter((r) => !onlyOutstanding || r.balance !== 0);
  },
  async billsByPartner(from?: string, to?: string, type?: string) {
    const params: unknown[] = [];
    let where = '1 = 1';
    if (from) { where += ' AND b.bill_date >= ?'; params.push(from); }
    if (to) { where += ' AND b.bill_date <= ?'; params.push(to); }
    if (type) { where += ' AND p.partner_type = ?'; params.push(type); }
    const rows: Record<string, unknown>[] = await AppDataSource.query(`SELECT p.id, p.code, p.name, p.partner_type AS partnerType,
      COUNT(*) AS billCount, SUM(b.status = 'cancelled') AS cancelledCount, SUM(b.status = 'refunded') AS refundedCount,
      SUM(b.gross_total) AS grossTotal, SUM(CASE WHEN b.status = 'cancelled' THEN b.gross_total - b.refunded_amount ELSE 0 END) AS cancelledTotal,
      SUM(b.refunded_amount) AS refundedTotal, SUM(CASE WHEN b.status <> 'cancelled' THEN b.commission_amount ELSE 0 END) AS commissionTotal
      FROM referral_partner_bills b JOIN referral_partners p ON p.id = b.partner_id WHERE ${where} GROUP BY p.id, p.code, p.name, p.partner_type ORDER BY p.name LIMIT 500`, params);
    return rows.map((r) => {
      const gross = num(r.grossTotal as string); const cancelled = num(r.cancelledTotal as string); const refunded = num(r.refundedTotal as string);
      return { partnerId: Number(r.id), code: r.code, name: r.name, partnerType: r.partnerType, billCount: Number(r.billCount), cancelledCount: Number(r.cancelledCount), refundedCount: Number(r.refundedCount), grossTotal: gross, cancelledTotal: cancelled, refundedTotal: refunded, netTotal: Math.round((gross - cancelled - refunded) * 100) / 100, commissionTotal: num(r.commissionTotal as string) };
    });
  },
  async commissionDue(partnerId?: number, periodTo?: string) {
    const params: unknown[] = [];
    let where = "b.status <> 'cancelled' AND b.payout_id IS NULL AND b.commission_amount > 0";
    if (partnerId) { where += ' AND b.partner_id = ?'; params.push(partnerId); }
    if (periodTo) { where += ' AND b.bill_date <= ?'; params.push(periodTo); }
    const rows: Record<string, unknown>[] = await AppDataSource.query(`SELECT p.id, p.code, p.name, p.partner_type AS partnerType, p.commission_percent AS commissionPercent,
      COUNT(*) AS billCount, SUM(b.gross_total - b.refunded_amount) AS netBilled, SUM(b.commission_amount) AS commissionDue, DATE_FORMAT(MIN(b.bill_date), '%Y-%m-%d') AS oldestBill
      FROM referral_partner_bills b JOIN referral_partners p ON p.id = b.partner_id WHERE ${where} GROUP BY p.id, p.code, p.name, p.partner_type, p.commission_percent ORDER BY commissionDue DESC LIMIT 500`, params);
    return rows.map((r) => ({
      partnerId: Number(r.id), code: r.code, name: r.name, partnerType: r.partnerType, commissionPercent: num(r.commissionPercent as string), billCount: Number(r.billCount),
      netBilled: num(r.netBilled as string), commissionDue: num(r.commissionDue as string),
      oldestBill: (r.oldestBill as string | null) ?? null,
    }));
  },
};
