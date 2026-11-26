import { AppDataSource } from '../../../config/data-source.js';
import { Doctor, OperatingRoom, Patient, SurgeryCase } from '../../../database/entities/index.js';
import { ConflictError, NotFoundError } from '../../../shared/errors/AppError.js';
import { nextSequenceNumber } from '../../patients/services/number-sequence.service.js';
import type { CreateRoomInput, ScheduleSurgeryInput, SurgeryActionInput, UpdateRoomInput } from '../validators/surgery.validators.js';

const relations = { patient: true, surgeon: true, room: true, createdBy: true, updatedBy: true } as const;

export const surgeryService = {
  rooms(includeInactive = false) { return AppDataSource.getRepository(OperatingRoom).find({ where: includeInactive ? {} : { isActive: true }, order: { code: 'ASC' } }); },
  async createRoom(input: CreateRoomInput) {
    const repo = AppDataSource.getRepository(OperatingRoom);
    if (await repo.exist({ where: { code: input.code } })) throw new ConflictError('An operating room with this code already exists');
    return repo.save(repo.create({ code: input.code, name: input.name, isActive: true }));
  },
  /** Rooms are never deleted (past cases point to them); switch one off to stop new bookings in it. */
  async updateRoom(id: number, input: UpdateRoomInput) {
    const repo = AppDataSource.getRepository(OperatingRoom);
    const room = await repo.findOne({ where: { id } });
    if (!room) throw new NotFoundError('Operating room not found');
    if (input.name !== undefined) room.name = input.name;
    if (input.isActive !== undefined) room.isActive = input.isActive;
    return repo.save(room);
  },
  /** OT record of a completed surgery, editable afterwards (e.g. notes written after leaving theatre). */
  async updateNotes(id: number, input: { outcomeNote?: string; anaesthesiaType?: string | null; operativeNotes?: string | null; implants?: string | null }, userId: number | null) {
    const repo = AppDataSource.getRepository(SurgeryCase);
    const record = await repo.findOne({ where: { id } });
    if (!record) throw new NotFoundError('Surgery case not found');
    if (record.status !== 'completed') throw new ConflictError('OT notes are written once the surgery is completed');
    if (input.outcomeNote !== undefined) record.outcomeNote = input.outcomeNote;
    if (input.anaesthesiaType !== undefined) record.anaesthesiaType = input.anaesthesiaType || null;
    if (input.operativeNotes !== undefined) record.operativeNotes = input.operativeNotes || null;
    if (input.implants !== undefined) record.implants = input.implants || null;
    record.updatedById = userId;
    await repo.save(record);
    return repo.findOne({ where: { id }, relations });
  },
  async cases(filters: { status?: SurgeryCase['status']; patientId?: number }) {
    const rows = await AppDataSource.getRepository(SurgeryCase).find({ where: { ...(filters.status ? { status: filters.status } : {}), ...(filters.patientId ? { patientId: filters.patientId } : {}) }, relations, order: { plannedStart: 'DESC' }, take: 500 });
    if (!rows.length) return [];
    // Billed: the case number is on an active inpatient bill line or on a surgery bill. Advance: taken against this case
    // (on the inpatient bill, or as a day-care advance receipt), so the surgery bill and a cancellation can use it.
    const numbers = rows.map((r) => r.caseNumber);
    const marks = numbers.map(() => '?').join(',');
    const billed = new Set<string>((await AppDataSource.query(
      `SELECT s.case_number AS n FROM surgery_cases s WHERE s.case_number IN (${marks}) AND (
         EXISTS (SELECT 1 FROM inpatient_charges c WHERE c.status = 'active' AND c.description LIKE CONCAT('%(', s.case_number, ')%'))
         OR EXISTS (SELECT 1 FROM invoices i WHERE i.status <> 'cancelled' AND i.notes LIKE CONCAT('Surgery bill | Case: ', s.case_number, '%')))`, numbers)).map((r: { n: string }) => r.n));
    const advances = new Map<string, number>();
    for (const r of await AppDataSource.query(
      `SELECT s.case_number AS n,
         COALESCE((SELECT SUM(a.amount) FROM inpatient_advances a WHERE a.status = 'active' AND a.reference = CONCAT('Surgery advance ', s.case_number)), 0)
         + COALESCE((SELECT SUM(i.paid_amount) FROM invoices i WHERE i.status <> 'cancelled' AND i.notes LIKE CONCAT('Surgery advance | Case: ', s.case_number, '%')), 0) AS amount
       FROM surgery_cases s WHERE s.case_number IN (${marks})`, numbers)) advances.set(r.n, Number(r.amount));
    return rows.map((r) => ({ ...r, billed: billed.has(r.caseNumber), advancePaid: advances.get(r.caseNumber) ?? 0 }));
  },
  async schedule(input: ScheduleSurgeryInput, userId: number | null) {
    return AppDataSource.transaction(async (manager) => {
      const patient = await manager.getRepository(Patient).createQueryBuilder('patient').setLock('pessimistic_write').where('patient.id = :id', { id: input.patientId }).getOne();
      if (!patient || !patient.isActive) throw new NotFoundError('Active patient not found');
      const surgeon = await manager.getRepository(Doctor).createQueryBuilder('doctor').setLock('pessimistic_write').where('doctor.id = :id', { id: input.surgeonId }).getOne();
      if (!surgeon || !surgeon.isActive) throw new NotFoundError('Active surgeon not found');
      const room = await manager.getRepository(OperatingRoom).createQueryBuilder('room').setLock('pessimistic_write').where('room.id = :id', { id: input.roomId }).getOne();
      if (!room || !room.isActive) throw new NotFoundError('Active operating room not found');
      const start = new Date(input.plannedStart); const end = new Date(input.plannedEnd);
      const conflict = await manager.getRepository(SurgeryCase).createQueryBuilder('surgery').where('surgery.status IN (:...statuses)', { statuses: ['scheduled', 'in_progress'] }).andWhere('surgery.planned_start < :end AND surgery.planned_end > :start', { start, end }).andWhere('(surgery.patient_id = :patientId OR surgery.surgeon_id = :surgeonId OR surgery.room_id = :roomId)', { patientId: input.patientId, surgeonId: input.surgeonId, roomId: input.roomId }).getOne();
      if (conflict) throw new ConflictError('Patient, surgeon, or operating room has an overlapping case');
      const record = await manager.getRepository(SurgeryCase).save(manager.getRepository(SurgeryCase).create({ caseNumber: await nextSequenceNumber(manager, 'SURG', 'SURG', 6), patientId: input.patientId, surgeonId: input.surgeonId, roomId: input.roomId, procedure: input.procedure, plannedStart: start, plannedEnd: end, status: 'scheduled', startedAt: null, completedAt: null, outcomeNote: null, cancelReason: null, createdById: userId, updatedById: null }));
      return manager.getRepository(SurgeryCase).findOne({ where: { id: record.id }, relations });
    });
  },
  async action(id: number, input: SurgeryActionInput, userId: number | null) {
    return AppDataSource.transaction(async (manager) => {
      const repo = manager.getRepository(SurgeryCase);
      const record = await repo.createQueryBuilder('surgery').setLock('pessimistic_write').where('surgery.id = :id', { id }).getOne();
      if (!record) throw new NotFoundError('Surgery case not found');
      if (input.action === 'start') {
        if (record.status !== 'scheduled') throw new ConflictError('Only scheduled cases can be started');
        await manager.getRepository(Doctor).createQueryBuilder('doctor').setLock('pessimistic_write').where('doctor.id = :id', { id: record.surgeonId }).getOne();
        await manager.getRepository(OperatingRoom).createQueryBuilder('room').setLock('pessimistic_write').where('room.id = :id', { id: record.roomId }).getOne();
        const active = await repo.createQueryBuilder('surgery').where('surgery.id <> :id', { id }).andWhere('surgery.status = :status', { status: 'in_progress' }).andWhere('(surgery.room_id = :roomId OR surgery.surgeon_id = :surgeonId)', { roomId: record.roomId, surgeonId: record.surgeonId }).getOne();
        if (active) throw new ConflictError('Surgeon or operating room already has a case in progress');
        record.status = 'in_progress'; record.startedAt = new Date();
      } else if (input.action === 'complete') {
        if (record.status !== 'in_progress') throw new ConflictError('Only cases in progress can be completed');
        record.status = 'completed'; record.completedAt = new Date(); record.outcomeNote = input.outcomeNote;
        record.anaesthesiaType = input.anaesthesiaType || null; record.operativeNotes = input.operativeNotes || null; record.implants = input.implants || null;
      } else {
        if (record.status !== 'scheduled') throw new ConflictError('Only scheduled cases can be cancelled');
        record.status = 'cancelled'; record.cancelReason = input.reason;
      }
      record.updatedById = userId;
      await repo.save(record);
      return repo.findOne({ where: { id }, relations });
    });
  },
};
