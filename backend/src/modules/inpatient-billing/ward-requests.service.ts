import { In } from 'typeorm';
import { AppDataSource } from '../../config/data-source.js';
import { InventoryBatch } from '../../database/entities/InventoryBatch.js';
import { Medication } from '../../database/entities/Medication.js';
import { StockTransaction } from '../../database/entities/StockTransaction.js';
import { InpatientCharge } from '../../database/entities/InpatientCharge.js';
import { WardMedicineRequest } from '../../database/entities/WardMedicineRequest.js';
import { WardMedicineRequestLine } from '../../database/entities/WardMedicineRequestLine.js';
import { WardMedicineIssue } from '../../database/entities/WardMedicineIssue.js';
import { WardMedicineIssueAllocation } from '../../database/entities/WardMedicineIssueAllocation.js';
import { WardMedicineReturn } from '../../database/entities/WardMedicineReturn.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import { nextSequenceNumber } from '../patients/services/number-sequence.service.js';
import { admissionRow, assertInvoiceAmount, assertOpen, cents, fromCents, lockAccount, today } from './inpatient-billing.shared.js';
import type { IssueInput, ReturnInput, WardRequestInput, WardRequestListInput } from './inpatient-billing.validators.js';

const requests = () => AppDataSource.getRepository(WardMedicineRequest);
export const wardRequestsService = {
  async medications(search: string) {
    const rows = await AppDataSource.getRepository(Medication).createQueryBuilder('m').where('m.is_active = 1').andWhere('(m.brand_name LIKE :s OR m.generic_name LIKE :s OR m.medicine_code LIKE :s)', { s: `%${search}%` }).orderBy('m.brand_name', 'ASC').take(100).getMany();
    return rows.map(m => ({ id: m.id, code: m.medicineCode, name: m.brandName, genericName: m.genericName }));
  },
  async list(q: WardRequestListInput) {
    const qb = requests().createQueryBuilder('r').orderBy('r.requested_at', 'DESC').take(500);
    if (q.admissionId) qb.andWhere('r.admission_id = :id', { id: q.admissionId });
    if (q.status === 'pending') qb.andWhere('r.status IN (:...statuses)', { statuses: ['requested', 'partially_issued'] });
    else if (q.status !== 'all') qb.andWhere('r.status = :status', { status: q.status });
    if (q.from) qb.andWhere('r.requested_at >= :from', { from: `${q.from} 00:00:00` });
    if (q.to) qb.andWhere('r.requested_at < DATE_ADD(:to, INTERVAL 1 DAY)', { to: q.to });
    if (q.search) qb.andWhere('r.request_number LIKE :search', { search: `%${q.search}%` });
    return qb.getMany();
  },
  async get(id: number) {
    const request = await requests().findOneBy({ id });
    if (!request) throw new NotFoundError('Ward request not found');
    const lines = await AppDataSource.getRepository(WardMedicineRequestLine).find({ where: { requestId: id }, order: { id: 'ASC' } });
    const medications = await AppDataSource.getRepository(Medication).findBy({ id: In(lines.map(l => l.medicationId)) });
    const names = new Map(medications.map(m => [m.id, m.brandName]));
    const issues = await AppDataSource.getRepository(WardMedicineIssue).find({ where: { requestId: id }, order: { id: 'ASC' } });
    const allocations = issues.length ? await AppDataSource.getRepository(WardMedicineIssueAllocation).findBy({ issueId: In(issues.map(i => i.id)) }) : [];
    return { ...request, lines: lines.map(l => ({ ...l, medicationName: names.get(l.medicationId) ?? null })), issues: issues.map(i => ({ ...i, allocations: allocations.filter(a => a.issueId === i.id).map(a => ({ ...a, unitPrice: Number(a.unitPrice) })) })) };
  },
  async create(input: WardRequestInput, userId: number) {
    const id = await AppDataSource.transaction(async m => {
      const account = await lockAccount(m, input.admissionId); assertOpen(account);
      const admission = await admissionRow(m, input.admissionId);
      if (!['admitted', 'transferred'].includes(admission.status)) throw new ConflictError('Admission is not active');
      const medications = await m.getRepository(Medication).findBy({ id: In(input.lines.map(l => l.medicationId)) });
      if (medications.length !== input.lines.length || medications.some(v => !v.isActive)) throw new ValidationError('One or more medications are inactive or missing');
      const request = await m.getRepository(WardMedicineRequest).save(m.getRepository(WardMedicineRequest).create({ requestNumber: await nextSequenceNumber(m, 'IPB_WRQ', 'WRQ', 6), admissionId: admission.id, patientId: admission.patientId, wardId: admission.wardId, status: 'requested', notes: input.notes || null, requestedByUserId: userId }));
      await m.getRepository(WardMedicineRequestLine).save(input.lines.map(l => m.getRepository(WardMedicineRequestLine).create({ requestId: request.id, medicationId: l.medicationId, requestedQuantity: l.quantity, issuedQuantity: 0, returnedQuantity: 0, instructions: l.instructions || null })));
      return request.id;
    });
    return this.get(id);
  },
  async issue(id: number, input: IssueInput, userId: number) {
    const issueId = await AppDataSource.transaction(async m => {
      const preview = await m.getRepository(WardMedicineRequest).findOneBy({ id });
      if (!preview) throw new NotFoundError('Ward request not found');
      const account = await lockAccount(m, preview.admissionId); assertOpen(account);
      const request = await m.getRepository(WardMedicineRequest).findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!request || !['requested', 'partially_issued'].includes(request.status)) throw new ConflictError('Request cannot be issued');
      const lines = await m.getRepository(WardMedicineRequestLine).find({ where: { requestId: id }, lock: { mode: 'pessimistic_write' } });
      const selected = new Map(input.lines.map(l => [l.lineId, l.quantity]));
      if ([...selected.keys()].some(lineId => !lines.some(l => l.id === lineId))) throw new ValidationError('Request line does not belong to this request');
      for (const l of lines) if ((selected.get(l.id) ?? 0) > l.requestedQuantity - l.issuedQuantity) throw new ConflictError('Issue exceeds the outstanding requested quantity');
      const issue = await m.getRepository(WardMedicineIssue).save(m.getRepository(WardMedicineIssue).create({ issueNumber: await nextSequenceNumber(m, 'IPB_WIS', 'WIS', 6), requestId: id, status: 'issued', notes: input.notes || null, issuedByUserId: userId }));
      const day = await today(m);
      for (const line of lines.filter(l => selected.has(l.id)).sort((a,b) => a.medicationId-b.medicationId)) {
        await m.getRepository(Medication).createQueryBuilder('med').setLock('pessimistic_write').where('med.id = :id', { id: line.medicationId }).getOne();
        const medication = await m.getRepository(Medication).findOneBy({ id: line.medicationId });
        if (!medication?.isActive) throw new ValidationError('Medication is inactive');
        let remaining = selected.get(line.id)!;
        const batches = await m.getRepository(InventoryBatch).createQueryBuilder('b').setLock('pessimistic_write').where('b.medication_id = :id AND b.is_active = 1 AND b.is_quarantined = 0 AND b.expiry_date >= :day AND b.quantity > 0', { id: line.medicationId, day }).orderBy('b.expiry_date','ASC').addOrderBy('b.id','ASC').getMany();
        for (const batch of batches) {
          if (remaining === 0) break;
          const quantity = Math.min(remaining, batch.quantity);
          const unitPrice = cents(batch.sellingPrice), chargeAmount = quantity * unitPrice;
          assertInvoiceAmount(chargeAmount);
          batch.quantity -= quantity; await m.getRepository(InventoryBatch).save(batch);
          const stock = await m.getRepository(StockTransaction).save(m.getRepository(StockTransaction).create({ batchId: batch.id, type: 'dispense', quantity: -quantity, patientId: request.patientId, prescriptionId: null, reference: issue.issueNumber, notes: 'Ward medicine issue', createdById: userId }));
          const allocation = await m.getRepository(WardMedicineIssueAllocation).save(m.getRepository(WardMedicineIssueAllocation).create({ issueId: issue.id, requestLineId: line.id, batchId: batch.id, quantity, returnedQuantity: 0, unitPrice: fromCents(unitPrice), stockTransactionId: stock.id }));
          await m.getRepository(InpatientCharge).save(m.getRepository(InpatientCharge).create({ accountId: account.id, admissionId: request.admissionId, category: 'pharmacy', chargeDate: day, description: `${medication.brandName} / ${batch.batchNumber}`.slice(0,255), chargeMasterId: null, doctorId: null, wardId: request.wardId, bedId: null, allocationId: allocation.id, quantity: quantity.toFixed(2), unitPrice: fromCents(unitPrice), amount: fromCents(chargeAmount), status: 'active', accrualKey: null, createdByUserId: userId }));
          remaining -= quantity;
        }
        if (remaining) throw new ConflictError(`Insufficient usable stock for ${medication.brandName}`);
        line.issuedQuantity += selected.get(line.id)!; await m.getRepository(WardMedicineRequestLine).save(line);
      }
      request.status = lines.every(l => l.issuedQuantity === l.requestedQuantity) ? 'issued' : 'partially_issued';
      await m.getRepository(WardMedicineRequest).save(request);
      return issue.id;
    });
    return { issueId, request: await this.get(id) };
  },
  async receive(issueId: number, userId: number) {
    const requestId = await AppDataSource.transaction(async m => {
      const issue = await m.getRepository(WardMedicineIssue).findOne({ where: { id: issueId }, lock: { mode: 'pessimistic_write' } });
      if (!issue) throw new NotFoundError('Ward issue not found');
      if (issue.status !== 'issued') throw new ConflictError('Issue already received');
      issue.status = 'received'; issue.receivedAt = new Date(); issue.receivedByUserId = userId;
      await m.getRepository(WardMedicineIssue).save(issue); return issue.requestId;
    });
    return this.get(requestId);
  },
  async returnMedicine(issueId: number, input: ReturnInput, userId: number) {
    const requestId = await AppDataSource.transaction(async m => {
      const issue = await m.getRepository(WardMedicineIssue).findOneBy({ id: issueId });
      if (!issue) throw new NotFoundError('Ward issue not found');
      if (issue.status !== 'received') throw new ConflictError('Acknowledge receipt before returning medicine');
      const request = await m.getRepository(WardMedicineRequest).findOneBy({ id: issue.requestId });
      if (!request) throw new NotFoundError('Ward request not found');
      const account = await lockAccount(m, request.admissionId); assertOpen(account, 'credited');
      const allocation = await m.getRepository(WardMedicineIssueAllocation).findOne({ where: { id: input.allocationId, issueId }, lock: { mode: 'pessimistic_write' } });
      if (!allocation) throw new NotFoundError('Issue allocation not found');
      if (input.quantity > allocation.quantity - allocation.returnedQuantity) throw new ConflictError('Return exceeds unreturned quantity');
      const line = await m.getRepository(WardMedicineRequestLine).findOneByOrFail({ id: allocation.requestLineId });
      await m.getRepository(Medication).createQueryBuilder('med').setLock('pessimistic_write').where('med.id = :id', { id: line.medicationId }).getOne();
      const batch = await m.getRepository(InventoryBatch).findOne({ where: { id: allocation.batchId }, lock: { mode: 'pessimistic_write' } });
      if (!batch) throw new NotFoundError('Original stock batch not found');
      batch.quantity += input.quantity; await m.getRepository(InventoryBatch).save(batch);
      const number = await nextSequenceNumber(m, 'IPB_WRT', 'WRT', 6);
      const stock = await m.getRepository(StockTransaction).save(m.getRepository(StockTransaction).create({ batchId: batch.id, type: 'receipt', quantity: input.quantity, patientId: request.patientId, prescriptionId: null, reference: number, notes: input.reason, createdById: userId }));
      await m.getRepository(WardMedicineReturn).save(m.getRepository(WardMedicineReturn).create({ returnNumber: number, allocationId: allocation.id, quantity: input.quantity, reason: input.reason, stockTransactionId: stock.id, returnedByUserId: userId }));
      allocation.returnedQuantity += input.quantity; await m.getRepository(WardMedicineIssueAllocation).save(allocation);
      line.returnedQuantity += input.quantity; await m.getRepository(WardMedicineRequestLine).save(line);
      const charge = await m.getRepository(InpatientCharge).findOne({ where: { allocationId: allocation.id, status: 'active' }, lock: { mode: 'pessimistic_write' } });
      if (!charge) throw new ConflictError('Active pharmacy charge not found');
      const remaining = allocation.quantity - allocation.returnedQuantity;
      if (remaining === 0) { charge.status = 'cancelled'; charge.cancelReason = `Returned: ${input.reason}`.slice(0,500); charge.cancelledAt = new Date(); charge.cancelledByUserId = userId; }
      else { charge.quantity = remaining.toFixed(2); charge.amount = fromCents(remaining * cents(allocation.unitPrice)); }
      await m.getRepository(InpatientCharge).save(charge);
      return request.id;
    });
    return this.get(requestId);
  },
};
