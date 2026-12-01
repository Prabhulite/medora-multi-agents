import { AppDataSource } from '../../../config/data-source.js';
import { moveEmergencyBillsToAdmission } from '../../inpatient-billing/inpatient-billing.service.js';
import { IsNull } from 'typeorm';
import { Admission, AdmissionHomeMedicationReview, Bed, BedTransfer, Department, DischargeHomeMedicationReview, DischargeMedicationReview, Doctor, HomeMedication, MedicationAdministration, NursingCarePlan, NursingCarePlanReview, NursingHandoff, NursingHandoffAssignment, NursingHandoffEscalation, NursingObservation, Patient, PatientAuditLog, PatientVisit, Prescription, Ward, Medication, User, UserNotification } from '../../../database/entities/index.js';
import { ADMITTED_NOTE, closeOpVisit } from '../../visits/services/op-checkout.js';
import { assertNoRecordedAllergy } from '../../clinical/services/allergy-check.js';
import { assertNotTooSoon, findMedicineByScan, wristbandMatches } from './bedside-scan.js';
import { env } from '../../../config/env.js';
import { ConflictError, NotFoundError, ValidationError } from '../../../shared/errors/AppError.js';
import { nextMonthlyNumber } from '../../patients/services/number-sequence.service.js';
import type { CreateAdmissionInput } from '../validators/inpatient.validators.js';
import type { z } from 'zod';
import { admissionMedicationReviewSchema, closeCarePlanSchema, continueCarePlanSchema, createCarePlanSchema, createNursingHandoffSchema, dischargeSummaryEditSchema, dischargeSummarySchema, escalateNursingHandoffSchema, medicationAdministrationSchema, nursingObservationSchema, reassignNursingHandoffSchema, transferBedSchema } from '../validators/inpatient.validators.js';

function carePlanResponse(plan: NursingCarePlan | null) {
  if (!plan) throw new NotFoundError('Care plan not found');
  const { createdBy, closedBy, ...fields } = plan;
  return { ...fields, createdBy: createdBy ? { fullName: createdBy.fullName } : null, closedBy: closedBy ? { fullName: closedBy.fullName } : null };
}

const staffReference = (user: User | null | undefined) => user ? { id: user.id, fullName: user.fullName } : null;
const medicationAdministrationResponse = (row: MedicationAdministration | null) => row ? { ...row, administeredBy: staffReference(row.administeredBy) } : null;
const transferResponse = (row: BedTransfer | null) => row ? { ...row, transferredBy: staffReference(row.transferredBy) } : null;
const observationResponse = (row: NursingObservation) => ({ ...row, recordedBy: staffReference(row.recordedBy) });
const handoffResponse = (row: NursingHandoff) => { const { outgoingBy, recipient, acknowledgedBy, closedOnDischargeBy, ...fields } = row; return { ...fields, outgoingBy: staffReference(outgoingBy), recipient: staffReference(recipient), acknowledgedBy: staffReference(acknowledgedBy), closedOnDischargeBy: staffReference(closedOnDischargeBy) }; };

type Manager = typeof AppDataSource.manager;

/**
 * Bed numbers are unique across the whole hospital, so "bed 101" always means one bed.
 * Switched-off beds keep their number too (they can be switched back on).
 */
async function assertBedNumbersFree(manager: Manager, numbers: string[], exceptBedId?: number) {
  if (!numbers.length) return;
  const rows: Array<{ number: string; wardName: string }> = await manager.query(
    `SELECT b.number AS number, w.name AS wardName FROM beds b JOIN wards w ON w.id = b.ward_id
      WHERE LOWER(b.number) IN (?) ${exceptBedId ? 'AND b.id <> ?' : ''}`,
    exceptBedId ? [numbers.map((n) => n.toLowerCase()), exceptBedId] : [numbers.map((n) => n.toLowerCase())],
  );
  if (rows.length) throw new ConflictError(`Bed ${rows.map((r) => `${r.number} (${r.wardName})`).join(', ')} already exists. Bed numbers must be different in every ward.`);
}

/** Beds that any record points at: admissions, transfers, charges, rates, or any other table linked to beds. */
async function bedsWithHistory(manager: Manager, bedIds: number[]): Promise<Set<number>> {
  const used = new Set<number>();
  if (!bedIds.length) return used;
  const links: Array<{ t: string; c: string }> = await manager.query(
    `SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME = 'beds' AND REFERENCED_COLUMN_NAME = 'id'`,
  );
  const known = [['admissions', 'bed_id'], ['bed_transfers', 'from_bed_id'], ['bed_transfers', 'to_bed_id'], ['inpatient_charges', 'bed_id'], ['inpatient_room_tariffs', 'bed_id']];
  const pairs = new Map<string, [string, string]>();
  for (const [t, c] of [...known, ...links.map((l) => [l.t, l.c])]) pairs.set(`${t}.${c}`, [t, c]);
  for (const [t, c] of pairs.values()) {
    const rows: Array<{ id: number }> = await manager.query(`SELECT DISTINCT \`${c}\` AS id FROM \`${t}\` WHERE \`${c}\` IN (?)`, [bedIds]).catch(() => []);
    for (const r of rows) used.add(Number(r.id));
  }
  return used;
}

export const inpatientService = {
  async nursingHandoffContext(handoffId: number) {
    const row = await AppDataSource.getRepository(NursingHandoff).findOne({ where: { id: handoffId }, select: { id: true, admissionId: true } });
    if (!row) throw new NotFoundError('Handoff not found');
    return { id: row.id, admissionId: row.admissionId };
  },
  async nursingHandoffEscalations(admissionId: number, handoffId: number) {
    if (!(await AppDataSource.getRepository(NursingHandoff).exist({ where: { id: handoffId, admissionId } }))) throw new NotFoundError('Handoff not found');
    const rows = await AppDataSource.getRepository(NursingHandoffEscalation).find({ where: { handoffId }, relations: { recipient: true, raisedBy: true }, order: { id: 'ASC' } });
    return rows.map(({ recipient, raisedBy, ...fields }) => ({ ...fields, recipient: staffReference(recipient), raisedBy: staffReference(raisedBy) }));
  },
  async escalateNursingHandoff(admissionId: number, handoffId: number, input: z.infer<typeof escalateNursingHandoffSchema>, userId: number | null) {
    if (!userId) throw new ValidationError('Staff identity is required');
    return AppDataSource.transaction(async (manager) => {
      const admission = await manager.getRepository(Admission).createQueryBuilder('admission').setLock('pessimistic_write').where('admission.id = :id', { id: admissionId }).getOne();
      if (!admission) throw new NotFoundError('Admission not found');
      if (admission.status === 'discharged') throw new ConflictError('Cannot escalate a handoff after discharge');
      const handoff = await manager.getRepository(NursingHandoff).createQueryBuilder('handoff').setLock('pessimistic_write').where('handoff.id = :handoffId AND handoff.admission_id = :admissionId', { handoffId, admissionId }).getOne();
      if (!handoff) throw new NotFoundError('Handoff not found');
      if (handoff.acknowledgedAt || handoff.closedOnDischargeAt) throw new ConflictError('Handoff is no longer pending');
      if (!handoff.acknowledgementDueAt || handoff.acknowledgementDueAt.getTime() > Date.now()) throw new ConflictError('Handoff is not overdue');
      if (input.recipientId === handoff.recipientId || input.recipientId === handoff.outgoingById) throw new ValidationError('Choose another staff member for escalation');
      const recipient = await manager.getRepository(User).createQueryBuilder('staff')
        .leftJoin('staff.roles', 'role', 'role.is_active = 1').leftJoin('role.permissions', 'permission')
        .leftJoin('staff.roles', 'viewRole', 'viewRole.is_active = 1')
        .leftJoin('viewRole.permissions', 'viewPermission', 'viewPermission.code = :viewCode', { viewCode: 'inpatient.view' })
        .where('staff.id = :recipientId AND staff.is_active = 1', { recipientId: input.recipientId })
        .andWhere('(staff.is_super_admin = 1 OR (permission.code = :code AND viewPermission.code = :viewCode))', { code: 'inpatient.update', viewCode: 'inpatient.view' }).getOne();
      if (!recipient) throw new ValidationError('Escalation recipient must have active inpatient view and update permissions');
      if (await manager.getRepository(NursingHandoffEscalation).exist({ where: { handoffId, recipientId: recipient.id } })) throw new ConflictError('Handoff has already been escalated to this staff member');
      const event = await manager.getRepository(NursingHandoffEscalation).save({ handoffId, recipientId: recipient.id, raisedById: userId, reason: input.reason });
      await manager.getRepository(UserNotification).save({ recipientId: recipient.id, kind: 'nursing_handoff_escalated', sourceId: handoffId, title: 'Overdue nursing handoff', message: `Handoff for admission ${admission.admissionNumber} is overdue. Review it in Inpatient Management.`, route: '/inpatient' });
      await manager.getRepository(PatientAuditLog).save({ patientId: admission.patientId, action: 'nursing_handoff_escalated', changedById: userId, changeSummary: `Overdue nursing handoff escalated for admission ${admission.admissionNumber}`, beforeData: JSON.stringify({ admissionId, handoffId }), afterData: JSON.stringify({ admissionId, handoffId, escalationId: event.id, recipientId: recipient.id }) });
      return { ...event, recipient: staffReference(recipient), raisedBy: staffReference(await manager.getRepository(User).findOneBy({ id: userId })) };
    });
  },
  async nursingHandoffAssignments(admissionId: number, handoffId: number) {
    if (!(await AppDataSource.getRepository(NursingHandoff).exist({ where: { id: handoffId, admissionId } }))) throw new NotFoundError('Handoff not found');
    const rows = await AppDataSource.getRepository(NursingHandoffAssignment).find({ where: { handoffId }, relations: { fromRecipient: true, toRecipient: true, changedBy: true }, order: { id: 'ASC' } });
    return rows.map(({ fromRecipient, toRecipient, changedBy, ...fields }) => ({ ...fields, fromRecipient: staffReference(fromRecipient), toRecipient: staffReference(toRecipient), changedBy: staffReference(changedBy) }));
  },
  async reassignNursingHandoff(admissionId: number, handoffId: number, input: z.infer<typeof reassignNursingHandoffSchema>, userId: number | null) {
    if (!userId) throw new ValidationError('Staff identity is required');
    return AppDataSource.transaction(async (manager) => {
      const admission = await manager.getRepository(Admission).createQueryBuilder('admission').setLock('pessimistic_write').where('admission.id = :id', { id: admissionId }).getOne();
      if (!admission) throw new NotFoundError('Admission not found');
      if (admission.status === 'discharged') throw new ConflictError('Cannot reassign a handoff after discharge');
      const handoff = await manager.getRepository(NursingHandoff).createQueryBuilder('handoff').setLock('pessimistic_write').where('handoff.id = :handoffId AND handoff.admission_id = :admissionId', { handoffId, admissionId }).getOne();
      if (!handoff) throw new NotFoundError('Handoff not found');
      if (handoff.acknowledgedAt) throw new ConflictError('Handoff is already acknowledged');
      if (handoff.closedOnDischargeAt) throw new ConflictError('Handoff was closed on discharge');
      if (input.recipientId === handoff.recipientId) throw new ConflictError('Handoff is already assigned to this staff member');
      if (input.recipientId === handoff.outgoingById) throw new ValidationError('Outgoing staff cannot receive their own handoff');
      const recipient = await manager.getRepository(User).createQueryBuilder('staff')
        .leftJoin('staff.roles', 'role', 'role.is_active = 1').leftJoin('role.permissions', 'permission')
        .leftJoin('staff.roles', 'viewRole', 'viewRole.is_active = 1')
        .leftJoin('viewRole.permissions', 'viewPermission', 'viewPermission.code = :viewCode', { viewCode: 'inpatient.view' })
        .where('staff.id = :recipientId AND staff.is_active = 1', { recipientId: input.recipientId })
        .andWhere('(staff.is_super_admin = 1 OR (permission.code = :code AND viewPermission.code = :viewCode))', { code: 'inpatient.update', viewCode: 'inpatient.view' }).getOne();
      if (!recipient) throw new ValidationError('Receiving staff must have active inpatient view and update permissions');
      const fromRecipientId = handoff.recipientId;
      handoff.recipientId = recipient.id;
      handoff.overdueRemindedAt = null;
      await manager.getRepository(NursingHandoff).save(handoff);
      const assignment = await manager.getRepository(NursingHandoffAssignment).save({ handoffId, fromRecipientId, toRecipientId: recipient.id, reason: input.reason, changedById: userId });
      await manager.getRepository(UserNotification).save({ recipientId: recipient.id, kind: 'nursing_handoff_reassigned', sourceId: handoff.id, title: 'Nursing handoff reassigned', message: `Handoff for admission ${admission.admissionNumber} is assigned to you. Review it in Inpatient Management by ${handoff.acknowledgementDueAt?.toISOString() ?? 'the recorded due time'}.`, route: '/inpatient' });
      await manager.getRepository(PatientAuditLog).save({ patientId: admission.patientId, action: 'nursing_handoff_reassigned', changedById: userId, changeSummary: `Nursing handoff reassigned for admission ${admission.admissionNumber}`, beforeData: JSON.stringify({ admissionId, handoffId, recipientId: fromRecipientId }), afterData: JSON.stringify({ admissionId, handoffId, assignmentId: assignment.id, recipientId: recipient.id }) });
      return handoffResponse((await manager.getRepository(NursingHandoff).findOne({ where: { id: handoffId }, relations: { outgoingBy: true, recipient: true, acknowledgedBy: true } }))!);
    });
  },
  async handoffReceivers(search: string, currentUserId: number) {
    const pattern = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
    const users = await AppDataSource.getRepository(User).createQueryBuilder('staff')
      .leftJoin('staff.roles', 'role', 'role.is_active = 1')
      .leftJoin('role.permissions', 'permission')
      .leftJoin('staff.roles', 'viewRole', 'viewRole.is_active = 1')
      .leftJoin('viewRole.permissions', 'viewPermission', 'viewPermission.code = :viewCode', { viewCode: 'inpatient.view' })
      .where('staff.is_active = 1 AND staff.id <> :currentUserId', { currentUserId })
      .andWhere('(staff.is_super_admin = 1 OR (permission.code = :code AND viewPermission.code = :viewCode))', { code: 'inpatient.update', viewCode: 'inpatient.view' })
      .andWhere('(staff.full_name LIKE :pattern OR staff.employee_id LIKE :pattern OR staff.username LIKE :pattern)', { pattern })
      .select(['staff.id', 'staff.fullName', 'staff.employeeId', 'staff.designation'])
      .distinct(true).orderBy('staff.fullName', 'ASC').take(20).getMany();
    return users.map(({ id, fullName, employeeId, designation }) => ({ id, fullName, employeeId, designation }));
  },
  async pendingNursingHandoffs(page: number, pageSize: number, recipientId: number | null = null, overdue = false) {
    const query = AppDataSource.getRepository(NursingHandoff).createQueryBuilder('handoff')
      .innerJoin('handoff.admission', 'admission')
      .innerJoin('admission.patient', 'patient')
      .innerJoin('admission.bed', 'bed')
      .innerJoin('bed.ward', 'ward')
      .innerJoin('handoff.outgoingBy', 'outgoing')
      .leftJoin('handoff.recipient', 'recipient')
      .where('handoff.acknowledged_at IS NULL AND handoff.closed_on_discharge_at IS NULL')
      .andWhere('admission.status IN (:...statuses)', { statuses: ['admitted', 'transferred'] });
    if (recipientId !== null) query.andWhere('handoff.recipient_id = :recipientId', { recipientId });
    if (overdue) query.andWhere('handoff.acknowledgement_due_at < CURRENT_TIMESTAMP');
    const total = await query.clone().getCount();
    const items = await query.select('handoff.id', 'id').addSelect('handoff.admissionId', 'admissionId')
      .addSelect('handoff.createdAt', 'createdAt').addSelect('outgoing.id', 'outgoingById')
      .addSelect('handoff.acknowledgementDueAt', 'acknowledgementDueAt')
      .addSelect('handoff.overdueRemindedAt', 'overdueRemindedAt')
      .addSelect('outgoing.fullName', 'outgoingByName')
      .addSelect('handoff.recipientId', 'recipientId')
      .addSelect('recipient.fullName', 'recipientName')
      .addSelect('admission.admissionNumber', 'admissionNumber')
      .addSelect('patient.mrdNumber', 'patientMrdNumber')
      .addSelect("CONCAT_WS(' ', patient.firstName, patient.middleName, patient.lastName)", 'patientName')
      .addSelect('ward.name', 'wardName').addSelect('bed.number', 'bedNumber')
      .orderBy('CASE WHEN handoff.acknowledgement_due_at IS NULL THEN 1 ELSE 0 END', 'ASC')
      .addOrderBy('handoff.acknowledgementDueAt', 'ASC').addOrderBy('handoff.id', 'ASC')
      .limit(pageSize).offset((page - 1) * pageSize).getRawMany();
    return { items, total, page, pageSize };
  },
  async nursingHandoffs(admissionId: number) {
    if (!(await AppDataSource.getRepository(Admission).exist({ where: { id: admissionId } }))) throw new NotFoundError('Admission not found');
    const rows = await AppDataSource.getRepository(NursingHandoff).find({ where: { admissionId }, relations: { outgoingBy: true, recipient: true, acknowledgedBy: true, closedOnDischargeBy: true }, order: { id: 'DESC' }, take: 100 });
    return rows.map(handoffResponse);
  },
  async createNursingHandoff(admissionId: number, input: z.infer<typeof createNursingHandoffSchema>, userId: number | null) {
    if (!userId) throw new ValidationError('Staff identity is required');
    const acknowledgementDueAt = new Date(input.acknowledgementDueAt);
    if (acknowledgementDueAt.getTime() <= Date.now()) throw new ValidationError('Acknowledgement due time must be in the future');
    return AppDataSource.transaction(async (manager) => {
      const admission = await manager.getRepository(Admission).createQueryBuilder('admission').setLock('pessimistic_write').where('admission.id = :id', { id: admissionId }).getOne();
      if (!admission) throw new NotFoundError('Admission not found');
      if (admission.status === 'discharged') throw new ConflictError('Cannot hand off a discharged admission');
      if (input.recipientId === userId) throw new ValidationError('Receiving staff must be different from outgoing staff');
      const recipient = await manager.getRepository(User).createQueryBuilder('staff')
        .leftJoin('staff.roles', 'role', 'role.is_active = 1')
        .leftJoin('role.permissions', 'permission')
        .leftJoin('staff.roles', 'viewRole', 'viewRole.is_active = 1')
        .leftJoin('viewRole.permissions', 'viewPermission', 'viewPermission.code = :viewCode', { viewCode: 'inpatient.view' })
        .where('staff.id = :recipientId AND staff.is_active = 1', { recipientId: input.recipientId })
        .andWhere('(staff.is_super_admin = 1 OR (permission.code = :code AND viewPermission.code = :viewCode))', { code: 'inpatient.update', viewCode: 'inpatient.view' }).getOne();
      if (!recipient) throw new ValidationError('Receiving staff must have active inpatient view and update permissions');
      const pending = await manager.getRepository(NursingHandoff).exist({ where: { admissionId, acknowledgedAt: IsNull(), closedOnDischargeAt: IsNull() } });
      if (pending) throw new ConflictError('A handoff is still awaiting acknowledgement');
      if (acknowledgementDueAt.getTime() <= Date.now()) throw new ValidationError('Acknowledgement due time must be in the future');
      const record = await manager.getRepository(NursingHandoff).save({ admissionId, conditionSummary: input.conditionSummary, pendingTasks: input.pendingTasks, safetyConcerns: input.safetyConcerns ?? null, outgoingById: userId, recipientId: recipient.id, acknowledgementDueAt });
      await manager.getRepository(UserNotification).save({ recipientId: recipient.id, kind: 'nursing_handoff_assigned', sourceId: record.id, title: 'Nursing handoff assigned', message: `Handoff for admission ${admission.admissionNumber} is assigned to you. Review it in Inpatient Management by ${acknowledgementDueAt.toISOString()}.`, route: '/inpatient' });
      await manager.getRepository(PatientAuditLog).save({ patientId: admission.patientId, action: 'nursing_handoff_created', changedById: userId, changeSummary: `Nursing handoff created for admission ${admission.admissionNumber}`, beforeData: null, afterData: JSON.stringify({ admissionId, handoffId: record.id, recipientId: recipient.id, acknowledgementDueAt }) });
      return handoffResponse((await manager.getRepository(NursingHandoff).findOne({ where: { id: record.id }, relations: { outgoingBy: true, recipient: true, acknowledgedBy: true } }))!);
    });
  },
  async acknowledgeNursingHandoff(admissionId: number, handoffId: number, userId: number | null) {
    if (!userId) throw new ValidationError('Staff identity is required');
    return AppDataSource.transaction(async (manager) => {
      const admission = await manager.getRepository(Admission).createQueryBuilder('admission').setLock('pessimistic_write').where('admission.id = :id', { id: admissionId }).getOne();
      if (!admission) throw new NotFoundError('Admission not found');
      if (admission.status === 'discharged') throw new ConflictError('Cannot acknowledge a handoff after discharge');
      const handoff = await manager.getRepository(NursingHandoff).createQueryBuilder('handoff').setLock('pessimistic_write').where('handoff.id = :handoffId AND handoff.admission_id = :admissionId', { handoffId, admissionId }).getOne();
      if (!handoff) throw new NotFoundError('Handoff not found');
      if (handoff.acknowledgedAt) throw new ConflictError('Handoff is already acknowledged');
      if (handoff.closedOnDischargeAt) throw new ConflictError('Handoff was closed on discharge');
      if (handoff.outgoingById === userId) throw new ConflictError('Outgoing staff cannot acknowledge their own handoff');
      if (handoff.recipientId && handoff.recipientId !== userId) throw new ConflictError('Handoff is assigned to another staff member');
      handoff.acknowledgedAt = new Date(); handoff.acknowledgedById = userId;
      await manager.getRepository(NursingHandoff).save(handoff);
      await manager.getRepository(PatientAuditLog).save({ patientId: admission.patientId, action: 'nursing_handoff_acknowledged', changedById: userId, changeSummary: `Nursing handoff acknowledged for admission ${admission.admissionNumber}`, beforeData: JSON.stringify({ admissionId, handoffId, acknowledged: false }), afterData: JSON.stringify({ admissionId, handoffId, acknowledged: true }) });
      return handoffResponse((await manager.getRepository(NursingHandoff).findOne({ where: { id: handoffId }, relations: { outgoingBy: true, recipient: true, acknowledgedBy: true } }))!);
    });
  },
  async dueCarePlans(page: number, pageSize: number) {
    const query = AppDataSource.getRepository(NursingCarePlan).createQueryBuilder('plan')
      .innerJoin('plan.admission', 'admission')
      .innerJoin('admission.patient', 'patient')
      .innerJoin('admission.bed', 'bed')
      .innerJoin('bed.ward', 'ward')
      .where('plan.status = :status AND plan.review_at <= :now', { status: 'active', now: new Date() })
      .andWhere('admission.status IN (:...statuses)', { statuses: ['admitted', 'transferred'] });
    const total = await query.clone().getCount();
    const items = await query.select('plan.id', 'id').addSelect('plan.admissionId', 'admissionId')
      .addSelect('plan.problem', 'problem').addSelect('plan.reviewAt', 'reviewAt')
      .addSelect('admission.admissionNumber', 'admissionNumber')
      .addSelect('patient.mrdNumber', 'patientMrdNumber')
      .addSelect("CONCAT_WS(' ', patient.firstName, patient.middleName, patient.lastName)", 'patientName')
      .addSelect('ward.name', 'wardName').addSelect('bed.number', 'bedNumber')
      .orderBy('plan.reviewAt', 'ASC').addOrderBy('plan.id', 'ASC')
      .limit(pageSize).offset((page - 1) * pageSize).getRawMany();
    return { items, total, page, pageSize };
  },
  async admissionMedicationReview(admissionId: number) {
    const admission = await AppDataSource.getRepository(Admission).findOne({ where: { id: admissionId } });
    if (!admission) throw new NotFoundError('Admission not found');
    const rows = await AppDataSource.getRepository(AdmissionHomeMedicationReview).find({ where: { admissionId }, order: { id: 'ASC' } });
    return { reviewedAt: admission.admissionMedicationsReviewedAt, reviewedById: admission.admissionMedicationsReviewedById, items: rows };
  },
  async recordAdmissionMedicationReview(admissionId: number, input: z.infer<typeof admissionMedicationReviewSchema>, userId: number | null) {
    return AppDataSource.transaction(async (manager) => {
      const admissionRepo = manager.getRepository(Admission);
      const admission = await admissionRepo.createQueryBuilder('admission').setLock('pessimistic_write').where('admission.id = :id', { id: admissionId }).getOne();
      if (!admission) throw new NotFoundError('Admission not found');
      if (admission.status === 'discharged') throw new ConflictError('Cannot review admission medications after discharge');
      await manager.getRepository(Patient).createQueryBuilder('patient').setLock('pessimistic_write').where('patient.id = :patientId', { patientId: admission.patientId }).getOneOrFail();
      const homeRows = await manager.getRepository(HomeMedication).createQueryBuilder('home').setLock('pessimistic_write').where('home.patient_id = :patientId', { patientId: admission.patientId }).andWhere('home.is_current = 1').orderBy('home.id', 'ASC').getMany();
      const reviewRepo = manager.getRepository(AdmissionHomeMedicationReview);
      const previousItems = await reviewRepo.find({ where: { admissionId } });
      const reviewedIds = new Set(previousItems.map((item) => item.homeMedicationId));
      const pendingRows = homeRows.filter((home) => !reviewedIds.has(home.id));
      if (admission.admissionMedicationsReviewedAt && pendingRows.length === 0) throw new ConflictError('No new current home medications need admission review');
      const decisions = new Map(input.homeMedicationReview.map((item) => [item.homeMedicationId, item]));
      if (decisions.size !== input.homeMedicationReview.length || decisions.size !== pendingRows.length || pendingRows.some((home) => !decisions.has(home.id))) throw new ValidationError('Review every current unreviewed home medication exactly once');
      const reviewedAt = new Date();
      for (const home of pendingRows) {
        const decision = decisions.get(home.id)!;
        if (decision.decision === 'continue') await assertNoRecordedAllergy(manager, admission.patientId, [home.medicineName]);
        await reviewRepo.save(reviewRepo.create({ admissionId, homeMedicationId: home.id, medicineName: home.medicineName, dosage: home.dosage, frequency: home.frequency, route: home.route, source: home.source, sourceDetail: home.sourceDetail, decision: decision.decision, reason: decision.decision === 'continue' ? null : decision.reason, reviewedAt, reviewedById: userId }));
      }
      const firstReview = !admission.admissionMedicationsReviewedAt;
      if (firstReview) {
        admission.admissionMedicationsReviewedAt = reviewedAt;
        admission.admissionMedicationsReviewedById = userId;
        await admissionRepo.save(admission);
      }
      await manager.getRepository(PatientAuditLog).save({ patientId: admission.patientId, action: firstReview ? 'admission_medications_reviewed' : 'admission_medications_review_added', changedById: userId, changeSummary: `${firstReview ? 'Reported home medications reviewed' : 'New reported home medications reviewed'} for admission ${admission.admissionNumber}`, beforeData: null, afterData: JSON.stringify({ admissionId, decisions: pendingRows.map((home) => ({ homeMedicationId: home.id, decision: decisions.get(home.id)!.decision })) }) });
      return { reviewedAt: admission.admissionMedicationsReviewedAt, reviewedById: admission.admissionMedicationsReviewedById, items: await reviewRepo.find({ where: { admissionId }, order: { id: 'ASC' } }) };
    });
  },
  async carePlans(admissionId: number) {
    if (!(await AppDataSource.getRepository(Admission).exist({ where: { id: admissionId } }))) throw new NotFoundError('Admission not found');
    return (await AppDataSource.getRepository(NursingCarePlan).find({ where: { admissionId }, relations: { createdBy: true, closedBy: true }, order: { createdAt: 'DESC' } })).map(carePlanResponse);
  },
  async carePlanReviews(admissionId: number, planId: number) {
    if (!(await AppDataSource.getRepository(NursingCarePlan).exist({ where: { id: planId, admissionId } }))) throw new NotFoundError('Care plan not found');
    const rows = await AppDataSource.getRepository(NursingCarePlanReview).find({ where: { carePlanId: planId }, relations: { reviewedBy: true }, order: { id: 'ASC' } });
    return rows.map(({ reviewedBy, ...row }) => ({ ...row, reviewedBy: staffReference(reviewedBy) }));
  },
  async continueCarePlan(admissionId: number, planId: number, input: z.infer<typeof continueCarePlanSchema>, userId: number | null) {
    const nextReviewAt = new Date(input.nextReviewAt);
    if (nextReviewAt.getTime() <= Date.now()) throw new ValidationError('Next review time must be in the future');
    return AppDataSource.transaction(async (manager) => {
      const admission = await manager.getRepository(Admission).createQueryBuilder('admission').setLock('pessimistic_write').where('admission.id = :id', { id: admissionId }).getOne();
      if (!admission) throw new NotFoundError('Admission not found');
      if (admission.status === 'discharged') throw new ConflictError('Cannot review a care plan after discharge');
      const plan = await manager.getRepository(NursingCarePlan).createQueryBuilder('plan').setLock('pessimistic_write').where('plan.id = :planId AND plan.admission_id = :admissionId', { planId, admissionId }).getOne();
      if (!plan) throw new NotFoundError('Care plan not found');
      if (plan.status !== 'active') throw new ConflictError('Care plan is already closed');
      const previousReviewAt = plan.reviewAt;
      const review = await manager.getRepository(NursingCarePlanReview).save({ carePlanId: planId, reviewNote: input.reviewNote, previousReviewAt, nextReviewAt, reviewedById: userId });
      plan.reviewAt = nextReviewAt;
      await manager.getRepository(NursingCarePlan).save(plan);
      await manager.getRepository(PatientAuditLog).save({ patientId: admission.patientId, action: 'care_plan_reviewed', changedById: userId, changeSummary: `Care plan reviewed for admission ${admission.admissionNumber}`, beforeData: JSON.stringify({ admissionId, carePlanId: planId, reviewAt: previousReviewAt }), afterData: JSON.stringify({ admissionId, carePlanId: planId, reviewId: review.id, reviewAt: nextReviewAt }) });
      return { ...review, reviewedBy: staffReference(userId ? await manager.getRepository(User).findOne({ where: { id: userId } }) : null) };
    });
  },
  async addCarePlan(admissionId: number, input: z.infer<typeof createCarePlanSchema>, userId: number | null) {
    return AppDataSource.transaction(async (manager) => {
      const admission = await manager.getRepository(Admission).createQueryBuilder('admission').setLock('pessimistic_write').where('admission.id = :id', { id: admissionId }).getOne();
      if (!admission) throw new NotFoundError('Admission not found');
      if (admission.status === 'discharged') throw new ConflictError('Cannot create a care plan after discharge');
      const record = await manager.getRepository(NursingCarePlan).save(manager.getRepository(NursingCarePlan).create({ admissionId, problem: input.problem, goal: input.goal, interventions: input.interventions, reviewAt: input.reviewAt ? new Date(input.reviewAt) : null, createdById: userId }));
      await manager.getRepository(PatientAuditLog).save({ patientId: admission.patientId, action: 'care_plan_created', changedById: userId, changeSummary: `Care plan created for admission ${admission.admissionNumber}`, beforeData: null, afterData: JSON.stringify({ admissionId, carePlanId: record.id, reviewAt: record.reviewAt }) });
      return carePlanResponse(await manager.getRepository(NursingCarePlan).findOne({ where: { id: record.id }, relations: { createdBy: true, closedBy: true } }));
    });
  },
  async closeCarePlan(admissionId: number, planId: number, input: z.infer<typeof closeCarePlanSchema>, userId: number | null) {
    return AppDataSource.transaction(async (manager) => {
      const admission = await manager.getRepository(Admission).createQueryBuilder('admission').setLock('pessimistic_write').where('admission.id = :id', { id: admissionId }).getOne();
      if (!admission) throw new NotFoundError('Admission not found');
      if (admission.status === 'discharged') throw new ConflictError('Cannot change a care plan after discharge');
      const plan = await manager.getRepository(NursingCarePlan).createQueryBuilder('plan').setLock('pessimistic_write').where('plan.id = :planId AND plan.admission_id = :admissionId', { planId, admissionId }).getOne();
      if (!plan) throw new NotFoundError('Care plan not found');
      if (plan.status !== 'active') throw new ConflictError('Care plan is already closed');
      plan.status = input.status; plan.reviewNote = input.reviewNote; plan.closedAt = new Date(); plan.closedById = userId;
      await manager.getRepository(NursingCarePlan).save(plan);
      await manager.getRepository(PatientAuditLog).save({ patientId: admission.patientId, action: 'care_plan_closed', changedById: userId, changeSummary: `Care plan ${input.status} for admission ${admission.admissionNumber}`, beforeData: JSON.stringify({ admissionId, carePlanId: plan.id, status: 'active' }), afterData: JSON.stringify({ admissionId, carePlanId: plan.id, status: input.status }) });
      return carePlanResponse(await manager.getRepository(NursingCarePlan).findOne({ where: { id: plan.id }, relations: { createdBy: true, closedBy: true } }));
    });
  },
  async medicationOrders(admissionId: number) {
    const admission = await AppDataSource.getRepository(Admission).findOne({ where: { id: admissionId } });
    if (!admission) throw new NotFoundError('Admission not found');
    return AppDataSource.getRepository(Prescription).find({ where: { patientId: admission.patientId, status: 'active' }, order: { createdAt: 'DESC' } });
  },
  /** Everything a printed discharge summary needs: patient, stay, doctor, and what was done during the stay. */
  async dischargeReport(admissionId: number) {
    const q = (sql: string, params: unknown[]) => AppDataSource.query(sql, params) as Promise<Array<Record<string, unknown>>>;
    const [a] = await q(
      `SELECT a.id, a.admission_number AS admissionNumber, a.admitted_at AS admittedAt, a.discharged_at AS dischargedAt, a.status, a.reason,
         a.discharge_summary AS dischargeSummary, a.discharge_diagnosis AS dischargeDiagnosis, a.discharge_medications AS dischargeMedications,
         a.follow_up_instructions AS followUpInstructions, a.discharge_details AS details,
         p.id AS patientId, p.mrd_number AS uhid, TRIM(CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name)) AS patientName, p.gender,
         p.date_of_birth AS dateOfBirth, p.age_years AS ageYears, p.blood_group AS bloodGroup,
         d.name AS doctorName, d.qualification AS doctorQualification, d.medical_registration_number AS doctorRegistration,
         dep.name AS departmentName, w.name AS wardName, b.number AS bedNumber, du.full_name AS dischargedByName
       FROM admissions a JOIN patients p ON p.id = a.patient_id LEFT JOIN doctor_master d ON d.id = a.doctor_id
       LEFT JOIN departments dep ON dep.id = a.department_id JOIN beds b ON b.id = a.bed_id JOIN wards w ON w.id = b.ward_id
       LEFT JOIN users du ON du.id = a.discharged_by_id WHERE a.id = ?`, [admissionId]);
    if (!a) throw new NotFoundError('Admission not found');
    const from = a.admittedAt as Date;
    const to = (a.dischargedAt as Date | null) ?? new Date();
    const patientId = Number(a.patientId);
    const [contact] = await q('SELECT mobile_number AS mobile FROM patient_contacts WHERE patient_id = ? ORDER BY id ASC LIMIT 1', [patientId]);
    const [address] = await q('SELECT address_line1 AS line1, address_line2 AS line2, city, district, state, pincode FROM patient_addresses WHERE patient_id = ? ORDER BY is_primary DESC, id ASC LIMIT 1', [patientId]);
    const allergies = await q('SELECT allergen, reaction, severity FROM patient_allergies WHERE patient_id = ? ORDER BY id ASC', [patientId]);
    const vitals = await q(
      `SELECT observed_at AS observedAt, temperature_c AS temperatureC, pulse_bpm AS pulseBpm, systolic_bp AS systolicBp, diastolic_bp AS diastolicBp, spo2_percent AS spo2Percent
       FROM nursing_observations WHERE admission_id = ? ORDER BY observed_at ASC, id ASC`, [admissionId]);
    const labs = await q(
      `SELECT test_name_snapshot AS testName, result_value AS resultValue, result_unit AS resultUnit, reference_range AS referenceRange,
         critical_result AS critical, COALESCE(verified_at, completed_at, ordered_at) AS resultAt
       FROM laboratory_orders WHERE patient_id = ? AND ordered_at BETWEEN ? AND ? AND status <> 'cancelled' AND result_value IS NOT NULL
       ORDER BY ordered_at ASC, id ASC LIMIT 200`, [patientId, from, to]);
    const imaging = await q(
      `SELECT study_name AS studyName, impression, reported_at AS reportedAt FROM radiology_orders
       WHERE patient_id = ? AND ordered_at BETWEEN ? AND ? AND cancelled_at IS NULL AND reported_at IS NOT NULL ORDER BY ordered_at ASC, id ASC LIMIT 100`, [patientId, from, to]);
    const surgeries = await q(
      `SELECT s.procedure, s.completed_at AS completedAt, s.started_at AS startedAt, s.outcome_note AS outcome, s.anaesthesia_type AS anaesthesiaType, s.operative_notes AS operativeNotes, s.implants, d.name AS surgeonName FROM surgery_cases s
       LEFT JOIN doctor_master d ON d.id = s.surgeon_id WHERE s.patient_id = ? AND s.status = 'completed' AND COALESCE(s.started_at, s.planned_start) BETWEEN ? AND ?
       ORDER BY s.started_at ASC, s.id ASC`, [patientId, from, to]);
    const ms = to.getTime() - new Date(from).getTime();
    const details = typeof a.details === 'string' ? JSON.parse(a.details as string) : a.details;
    return {
      admission: { ...a, id: Number(a.id), patientId, details: details ?? null, lengthOfStayDays: Math.max(1, Math.ceil(ms / 86_400_000)) },
      patient: { mobile: contact?.mobile ?? null, address: address ? [address.line1, address.line2, address.city, address.district, address.state, address.pincode].filter(Boolean).join(', ') : null, allergies },
      vitals: { first: vitals[0] ?? null, last: vitals.length > 1 ? vitals[vitals.length - 1] : null, count: vitals.length },
      labs: labs.map((l) => ({ ...l, critical: Boolean(Number(l.critical)) })),
      imaging, surgeries,
    };
  },
  async dischargeMedicationReview(admissionId: number) {
    const admission = await AppDataSource.getRepository(Admission).findOne({ where: { id: admissionId } });
    if (!admission) throw new NotFoundError('Admission not found');
    const rows = await AppDataSource.getRepository(DischargeMedicationReview).find({ where: { admissionId }, relations: { reviewedBy: true }, order: { id: 'ASC' } });
    const homeRows = await AppDataSource.getRepository(DischargeHomeMedicationReview).find({ where: { admissionId }, relations: { reviewedBy: true }, order: { id: 'ASC' } });
    return { medicationsReviewedAt: admission.medicationsReviewedAt, medicationsReviewedById: admission.medicationsReviewedById, items: rows.map(({ reviewedBy, ...row }) => ({ ...row, reviewedBy: staffReference(reviewedBy) })), homeItems: homeRows.map(({ reviewedBy, ...row }) => ({ ...row, reviewedBy: staffReference(reviewedBy) })) };
  },
  async medicationAdministrations(admissionId: number) {
    if (!(await AppDataSource.getRepository(Admission).exist({ where: { id: admissionId } }))) throw new NotFoundError('Admission not found');
    return (await AppDataSource.getRepository(MedicationAdministration).find({ where: { admissionId }, relations: { prescription: true, administeredBy: true }, order: { recordedAt: 'DESC' }, take: 200 })).map(medicationAdministrationResponse);
  },
  async addMedicationAdministration(admissionId: number, input: z.infer<typeof medicationAdministrationSchema>, userId: number | null) {
    return AppDataSource.transaction(async (manager) => {
      const admission = await manager.getRepository(Admission).createQueryBuilder('admission').setLock('pessimistic_write').where('admission.id = :id', { id: admissionId }).getOne();
      if (!admission) throw new NotFoundError('Admission not found');
      if (admission.status === 'discharged') throw new ConflictError('Cannot record medication after discharge');
      const prescription = await manager.getRepository(Prescription).findOne({ where: { id: input.prescriptionId, patientId: admission.patientId, status: 'active' } });
      if (!prescription) throw new ValidationError('Active prescription for this patient not found');
      // Bedside barcode checks: a wrong wristband or a medicine that is not this order is refused outright.
      const patientScan = input.patientScan?.trim() || null;
      const medicineScan = input.medicineScan?.trim() || null;
      if (patientScan) {
        const patient = await manager.getRepository(Patient).findOne({ where: { id: admission.patientId } });
        if (!wristbandMatches(patientScan, admission.admissionNumber, patient?.mrdNumber)) {
          throw new ConflictError('WRONG PATIENT: the wristband scanned does not belong to this admission. Stop and check the patient.', { reason: 'WRONG_PATIENT' });
        }
      }
      if (medicineScan) {
        const scanned = await findMedicineByScan(manager, medicineScan);
        if (!scanned) throw new ConflictError('The medicine barcode is not on the medicine list. Check the pack, or add its barcode in Price List.', { reason: 'UNKNOWN_MEDICINE' });
        if (!prescription.medicationId || scanned.id !== prescription.medicationId) {
          throw new ConflictError(`WRONG MEDICINE: scanned ${scanned.brandName}, but this order is ${prescription.medicineName}.`, { reason: 'WRONG_MEDICINE', scanned: scanned.brandName });
        }
      }
      const verifiedByScan = Boolean(patientScan && medicineScan);
      const scanSkipReason = input.scanSkipReason?.trim() || null;
      if (input.outcome === 'given') {
        if (env.MEDICATION_SCAN_REQUIRED && !verifiedByScan && (scanSkipReason ?? '').length < 5) {
          throw new ValidationError('Scan the patient wristband and the medicine, or write why scanning is not possible.', { reason: 'SCAN_REQUIRED' });
        }
        const medication = prescription.medicationId ? await manager.getRepository(Medication).findOne({ where: { id: prescription.medicationId } }) : null;
        await assertNoRecordedAllergy(manager, admission.patientId, [prescription.medicineName, medication?.brandName, medication?.genericName]);
        await assertNotTooSoon(manager, prescription, input.confirmEarly === true);
      }
      const earlyDoseConfirmed = input.outcome === 'given' && input.confirmEarly === true;
      const record = await manager.getRepository(MedicationAdministration).save(manager.getRepository(MedicationAdministration).create({
        admissionId, prescriptionId: prescription.id, outcome: input.outcome, doseGiven: input.outcome === 'given' ? input.doseGiven ?? null : null,
        route: input.outcome === 'given' ? input.route ?? prescription.route : null, notes: input.notes ?? null, administeredById: userId,
        patientScan, medicineScan, verifiedByScan, scanSkipReason: verifiedByScan ? null : scanSkipReason, earlyDoseConfirmed,
      }));
      await manager.getRepository(PatientAuditLog).save({ patientId: admission.patientId, action: 'medication_administration_recorded', changedById: userId, changeSummary: `Medication administration recorded for admission ${admission.admissionNumber}${verifiedByScan ? ' (barcode verified)' : ''}${earlyDoseConfirmed ? ' (early dose confirmed)' : ''}`, beforeData: null, afterData: JSON.stringify({ admissionId, administrationId: record.id, prescriptionId: prescription.id, outcome: input.outcome, verifiedByScan, scanSkipReason: verifiedByScan ? null : scanSkipReason, earlyDoseConfirmed }) });
      return medicationAdministrationResponse(await manager.getRepository(MedicationAdministration).findOne({ where: { id: record.id }, relations: { prescription: true, administeredBy: true } }));
    });
  },
  async transfers(admissionId: number) {
    if (!(await AppDataSource.getRepository(Admission).exist({ where: { id: admissionId } }))) throw new NotFoundError('Admission not found');
    return (await AppDataSource.getRepository(BedTransfer).find({ where: { admissionId }, relations: { fromBed: { ward: true }, toBed: { ward: true }, transferredBy: true }, order: { transferredAt: 'DESC' } })).map(transferResponse);
  },
  async transfer(id: number, input: z.infer<typeof transferBedSchema>, userId: number | null) {
    return AppDataSource.transaction(async (manager) => {
      const admission = await manager.getRepository(Admission).createQueryBuilder('admission').setLock('pessimistic_write').where('admission.id = :id', { id }).getOne();
      if (!admission) throw new NotFoundError('Admission not found');
      if (admission.status === 'discharged') throw new ConflictError('Cannot transfer a discharged admission');
      if (admission.bedId === input.toBedId) throw new ConflictError('Patient is already in this bed');
      const bedIds = [admission.bedId, input.toBedId].sort((a, b) => a - b);
      const lockedBeds = [];
      for (const bedId of bedIds) {
        const bed = await manager.getRepository(Bed).createQueryBuilder('bed').setLock('pessimistic_write').where('bed.id = :id', { id: bedId }).getOne();
        if (!bed) throw new NotFoundError('Bed not found');
        lockedBeds.push(bed);
      }
      const fromBed = lockedBeds.find((bed) => bed.id === admission.bedId)!;
      const toBed = lockedBeds.find((bed) => bed.id === input.toBedId)!;
      if (!toBed.isActive || toBed.status !== 'available') throw new ConflictError('Destination bed is not available');
      if (fromBed.status !== 'occupied') throw new ConflictError('Current bed is not occupied');
      fromBed.status = 'available'; toBed.status = 'occupied'; admission.bedId = toBed.id;
      await manager.getRepository(Bed).save([fromBed, toBed]);
      await manager.getRepository(Admission).save(admission);
      const transfer = await manager.getRepository(BedTransfer).save(manager.getRepository(BedTransfer).create({ admissionId: id, fromBedId: fromBed.id, toBedId: toBed.id, reason: input.reason, transferredById: userId }));
      await manager.getRepository(PatientAuditLog).save({ patientId: admission.patientId, action: 'inpatient_transferred', changedById: userId, changeSummary: `Bed transferred for admission ${admission.admissionNumber}`, beforeData: JSON.stringify({ admissionId: id, bedId: fromBed.id }), afterData: JSON.stringify({ admissionId: id, transferId: transfer.id, bedId: toBed.id }) });
      return transferResponse(await manager.getRepository(BedTransfer).findOne({ where: { id: transfer.id }, relations: { fromBed: { ward: true }, toBed: { ward: true }, transferredBy: true } }));
    });
  },
  async observations(admissionId: number) {
    if (!(await AppDataSource.getRepository(Admission).exist({ where: { id: admissionId } }))) throw new NotFoundError('Admission not found');
    return (await AppDataSource.getRepository(NursingObservation).find({ where: { admissionId }, relations: { recordedBy: true }, order: { observedAt: 'DESC' }, take: 100 })).map(observationResponse);
  },
  async addObservation(admissionId: number, input: z.infer<typeof nursingObservationSchema>, userId: number | null) {
    return AppDataSource.transaction(async (manager) => {
      const admission = await manager.getRepository(Admission).createQueryBuilder('admission').setLock('pessimistic_write').where('admission.id = :id', { id: admissionId }).getOne();
      if (!admission) throw new NotFoundError('Admission not found');
      if (admission.status === 'discharged') throw new ConflictError('Cannot record observations after discharge');
      const observation = await manager.getRepository(NursingObservation).save(manager.getRepository(NursingObservation).create({ admissionId, observedAt: new Date(), temperatureC: input.temperatureC == null ? null : input.temperatureC.toFixed(1), pulseBpm: input.pulseBpm ?? null, systolicBp: input.systolicBp ?? null, diastolicBp: input.diastolicBp ?? null, spo2Percent: input.spo2Percent ?? null, notes: input.notes ?? null, recordedById: userId }));
      await manager.getRepository(PatientAuditLog).save({ patientId: admission.patientId, action: 'nursing_observation_recorded', changedById: userId, changeSummary: `Nursing observation recorded for admission ${admission.admissionNumber}`, beforeData: null, afterData: JSON.stringify({ admissionId, observationId: observation.id }) });
      return observation;
    });
  },
  async wards() { return AppDataSource.getRepository(Ward).find({ where: { isActive: true }, relations: { beds: true }, order: { name: 'ASC' } }); },
  /** All wards (also switched-off ones) with all their beds, for the ward setup screen. */
  async wardsForSetup() {
    const wards = await AppDataSource.getRepository(Ward).find({ relations: { beds: true }, order: { name: 'ASC' } });
    const used = await bedsWithHistory(AppDataSource.manager, wards.flatMap((w) => (w.beds ?? []).map((b) => b.id)));
    return wards.map((w) => ({ ...w, beds: [...(w.beds ?? [])].sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true })).map((b) => ({ ...b, canDelete: b.status !== 'occupied' && !used.has(b.id) })) }));
  },
  /** Removes a bed added by mistake. A bed that any patient, transfer, charge or rate ever used can only be switched off. */
  async deleteBed(id: number) {
    return AppDataSource.transaction(async (manager) => {
      const bed = await manager.getRepository(Bed).createQueryBuilder('b').setLock('pessimistic_write').where('b.id = :id', { id }).getOne();
      if (!bed) throw new NotFoundError('Bed not found');
      if (bed.status === 'occupied' || (await bedsWithHistory(manager, [id])).has(id)) throw new ConflictError(`Bed ${bed.number} has patient or billing history, so it cannot be deleted; switch it off instead`);
      await manager.getRepository(Bed).delete({ id });
      return { id, number: bed.number };
    });
  },
  async createWard(input: { code: string; name: string; wardType: string; floor: number }) {
    const repo = AppDataSource.getRepository(Ward);
    if (await repo.exist({ where: { code: input.code } })) throw new ConflictError('A ward with this code already exists');
    return repo.save(repo.create({ code: input.code, name: input.name, wardType: input.wardType, floor: input.floor, isActive: true }));
  },
  async updateWard(id: number, input: { name?: string; wardType?: string; floor?: number; isActive?: boolean }) {
    return AppDataSource.transaction(async (manager) => {
      const repo = manager.getRepository(Ward);
      const ward = await repo.createQueryBuilder('w').setLock('pessimistic_write').where('w.id = :id', { id }).getOne();
      if (!ward) throw new NotFoundError('Ward not found');
      if (input.isActive === false && await manager.getRepository(Bed).exist({ where: { wardId: id, status: 'occupied' } })) throw new ConflictError('Shift the admitted patients to another ward before switching this ward off');
      Object.assign(ward, Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)));
      return repo.save(ward);
    });
  },
  async addBeds(wardId: number, numbers: string[]) {
    return AppDataSource.transaction(async (manager) => {
      const ward = await manager.getRepository(Ward).findOne({ where: { id: wardId } });
      if (!ward) throw new NotFoundError('Ward not found');
      const repeated = numbers.filter((n, i) => numbers.findIndex((m) => m.toLowerCase() === n.toLowerCase()) !== i);
      if (repeated.length) throw new ConflictError(`Bed ${[...new Set(repeated)].join(', ')} is listed twice`);
      await assertBedNumbersFree(manager, numbers);
      return manager.getRepository(Bed).save(numbers.map((number) => manager.getRepository(Bed).create({ wardId, number, status: 'available', isActive: true })));
    });
  },
  async updateBed(id: number, input: { number?: string; status?: 'available' | 'maintenance'; isActive?: boolean }) {
    return AppDataSource.transaction(async (manager) => {
      const repo = manager.getRepository(Bed);
      const bed = await repo.createQueryBuilder('b').setLock('pessimistic_write').where('b.id = :id', { id }).getOne();
      if (!bed) throw new NotFoundError('Bed not found');
      if (bed.status === 'occupied' && (input.status !== undefined || input.isActive === false)) throw new ConflictError('This bed has a patient; discharge or transfer them first');
      if (input.number && input.number.toLowerCase() !== bed.number.toLowerCase()) await assertBedNumbersFree(manager, [input.number], bed.id);
      if (input.number !== undefined) bed.number = input.number;
      if (input.status !== undefined) bed.status = input.status;
      if (input.isActive !== undefined) bed.isActive = input.isActive;
      return repo.save(bed);
    });
  },
  async beds() { return AppDataSource.getRepository(Bed).find({ where: { isActive: true }, relations: { ward: true }, order: { status: 'ASC', number: 'ASC' } }); },
  /**
   * What each admitted patient still owes, for the "Dues" button on the admissions list:
   * - runningBill: this stay's charges − discount + tax − advances, while the inpatient bill is not yet final
   *   (once final, it is an invoice and counted below);
   * - invoiceBalance / unpaidInvoices: every open or part-paid bill of the patient (OP, pharmacy, final inpatient bill);
   * - advanceCredit: advance paid beyond the running charges (money the hospital holds for the patient).
   */
  async admissionDues(admissionIds: number[]) {
    const ids = [...new Set(admissionIds.filter((id) => Number.isInteger(id) && id > 0))].slice(0, 500);
    if (!ids.length) return [];
    const toCents = (v: unknown) => Math.round(Number(v ?? 0) * 100);
    const admissions: Array<{ id: number; patientId: number }> = await AppDataSource.query('SELECT id, patient_id AS patientId FROM admissions WHERE id IN (?)', [ids]);
    if (!admissions.length) return [];
    const accounts: Array<{ id: number; admissionId: number; status: string; discount: string; tax: string }> = await AppDataSource.query('SELECT id, admission_id AS admissionId, status, discount, tax FROM inpatient_billing_accounts WHERE admission_id IN (?)', [ids]);
    const accountIds = accounts.map((a) => a.id);
    const sumBy = async (table: string) => new Map<number, number>(accountIds.length
      ? (await AppDataSource.query(`SELECT account_id AS accountId, SUM(amount) AS total FROM \`${table}\` WHERE status = 'active' AND account_id IN (?) GROUP BY account_id`, [accountIds]) as Array<{ accountId: number; total: string }>).map((r) => [Number(r.accountId), toCents(r.total)])
      : []);
    const charges = await sumBy('inpatient_charges');
    const advances = await sumBy('inpatient_advances');
    // Pharmacy part: medicines on this stay's bill (ward issues + counter / emergency issues).
    const pharmacyOnBill = new Map<number, number>(accountIds.length
      ? (await AppDataSource.query("SELECT account_id AS accountId, SUM(amount) AS total, COUNT(*) AS n FROM inpatient_charges WHERE status = 'active' AND category = 'pharmacy' AND account_id IN (?) GROUP BY account_id", [accountIds]) as Array<{ accountId: number; total: string }>).map((r) => [Number(r.accountId), toCents(r.total)])
      : []);
    const patientIds = [...new Set(admissions.map((a) => Number(a.patientId)))];
    const invoices = new Map<number, { count: number; cents: number }>((await AppDataSource.query(
      "SELECT patient_id AS patientId, COUNT(*) AS n, SUM(balance_amount) AS balance FROM invoices WHERE status IN ('open', 'partially_paid') AND balance_amount > 0 AND patient_id IN (?) GROUP BY patient_id", [patientIds],
    ) as Array<{ patientId: number; n: string; balance: string }>).map((r) => [Number(r.patientId), { count: Number(r.n), cents: toCents(r.balance) }]));
    // Unpaid pharmacy counter bills (part of the unpaid bills above, shown on their own too).
    const pharmacyInvoices = new Map<number, number>((await AppDataSource.query(
      "SELECT patient_id AS patientId, SUM(balance_amount) AS balance FROM invoices WHERE status IN ('open', 'partially_paid') AND balance_amount > 0 AND notes LIKE 'Pharmacy bill%' AND patient_id IN (?) GROUP BY patient_id", [patientIds],
    ) as Array<{ patientId: number; balance: string }>).map((r) => [Number(r.patientId), toCents(r.balance)]));
    return admissions.map(({ id, patientId }) => {
      const account = accounts.find((a) => Number(a.admissionId) === Number(id));
      let runningCents = 0, creditCents = 0;
      if (account && account.status !== 'finalized') {
        const net = Math.max(0, (charges.get(Number(account.id)) ?? 0) - toCents(account.discount) + toCents(account.tax));
        const diff = net - (advances.get(Number(account.id)) ?? 0);
        runningCents = Math.max(0, diff); creditCents = Math.max(0, -diff);
      }
      const inv = invoices.get(Number(patientId)) ?? { count: 0, cents: 0 };
      const pharmacyStayCents = account && account.status !== 'finalized' ? pharmacyOnBill.get(Number(account.id)) ?? 0 : 0;
      const pharmacyBillsCents = pharmacyInvoices.get(Number(patientId)) ?? 0;
      return {
        admissionId: Number(id), patientId: Number(patientId),
        runningBill: runningCents / 100, invoiceBalance: inv.cents / 100, unpaidInvoices: inv.count,
        advanceCredit: creditCents / 100, totalDue: (runningCents + inv.cents) / 100,
        // Pharmacy: medicines on this stay's running bill (paid at discharge) + unpaid pharmacy counter bills.
        pharmacyOnStayBill: pharmacyStayCents / 100, pharmacyUnpaidBills: pharmacyBillsCents / 100, pharmacyDue: (pharmacyStayCents + pharmacyBillsCents) / 100,
      };
    });
  },
  async admissions(filters: { status?: string; patientId?: number }) {
    return AppDataSource.getRepository(Admission).find({ where: { ...(filters.status ? { status: filters.status as Admission['status'] } : {}), ...(filters.patientId ? { patientId: filters.patientId } : {}) }, relations: { patient: true, bed: { ward: true }, doctor: true, department: true }, order: { admittedAt: 'DESC' } });
  },
  async admission(id: number) {
    const row = await AppDataSource.getRepository(Admission).findOne({ where: { id }, relations: { patient: true, bed: { ward: true }, doctor: true, department: true } });
    if (!row) throw new NotFoundError('Admission not found');
    return row;
  },
  async admit(input: CreateAdmissionInput, userId: number | null) {
    return AppDataSource.transaction(async (manager) => {
      const patient = await manager.getRepository(Patient).createQueryBuilder('patient').setLock('pessimistic_write').where('patient.id = :id', { id: input.patientId }).getOne();
      if (!patient || !patient.isActive) throw new NotFoundError('Active patient not found');
      const activeAdmission = await manager.getRepository(Admission).createQueryBuilder('admission').where('admission.patient_id = :patientId', { patientId: input.patientId }).andWhere('admission.status <> :discharged', { discharged: 'discharged' }).getOne();
      if (activeAdmission) throw new ConflictError('Patient already has an active admission');
      const bed = await manager.getRepository(Bed).createQueryBuilder('bed').setLock('pessimistic_write').leftJoinAndSelect('bed.ward', 'ward').where('bed.id = :id', { id: input.bedId }).andWhere('bed.is_active = 1').getOne();
      if (!bed) throw new NotFoundError('Bed not found');
      if (bed.status !== 'available') throw new ConflictError('Bed is not available');
      // A switched-off ward takes no new patients (its beds stay listed in Ward setup only).
      if (bed.ward && !bed.ward.isActive) throw new ConflictError(`${bed.ward.name} is switched off; choose a bed in another ward`);
      if (input.doctorId && !(await manager.getRepository(Doctor).findOne({ where: { id: input.doctorId, isActive: true } }))) throw new ValidationError('Doctor is invalid or inactive');
      if (input.departmentId && !(await manager.getRepository(Department).findOne({ where: { id: input.departmentId, isActive: true } }))) throw new ValidationError('Department is invalid or inactive');
      const admission = manager.getRepository(Admission).create({ admissionNumber: await nextMonthlyNumber(manager, 'IP'), patientId: input.patientId, bedId: input.bedId, doctorId: input.doctorId ?? null, departmentId: input.departmentId ?? null, admittedAt: new Date(), status: 'admitted', reason: input.reason ?? null, createdById: userId });
      bed.status = 'occupied'; await manager.getRepository(Bed).save(bed);
      const saved = await manager.getRepository(Admission).save(admission);
      // Came from the ER (still there): the ER running bill moves onto this inpatient bill.
      await moveEmergencyBillsToAdmission(manager, saved.id, userId);
      await manager.getRepository(PatientAuditLog).save({ patientId: patient.id, action: 'inpatient_admitted', changedById: userId, changeSummary: `Patient admitted: ${saved.admissionNumber}`, beforeData: null, afterData: JSON.stringify({ admissionId: saved.id, bedId: saved.bedId }) });
      // Admitted from OPD: the patient's open OP visit closes, so they leave the OPD and doctor queues.
      const openVisits = await manager.getRepository(PatientVisit).createQueryBuilder('visit').setLock('pessimistic_write')
        .where('visit.patient_id = :patientId AND visit.visit_type = :op AND visit.checked_out_at IS NULL', { patientId: patient.id, op: 'OP' })
        .andWhere('visit.status NOT IN (:...closed)', { closed: ['cancelled', 'completed'] }).getMany();
      for (const visit of openVisits) {
        visit.notes = [visit.notes, `${ADMITTED_NOTE} ${saved.admissionNumber}`].filter(Boolean).join('\n').slice(0, 2000);
        await closeOpVisit(manager, visit, userId, `OP visit ${visit.opNumber || visit.visitNumber} closed: patient admitted (${saved.admissionNumber})`);
      }
      return saved;
    });
  },
  async discharge(id: number, summary: z.infer<typeof dischargeSummarySchema>, userId: number | null) {
    return AppDataSource.transaction(async (manager) => {
      const admission = await manager.getRepository(Admission).createQueryBuilder('admission').setLock('pessimistic_write').where('admission.id = :id', { id }).getOne();
      if (!admission) throw new NotFoundError('Admission not found');
      if (admission.status === 'discharged') throw new ConflictError('Admission is already discharged');
      const previousStatus = admission.status;
      await manager.getRepository(Patient).createQueryBuilder('patient').setLock('pessimistic_write').where('patient.id = :patientId', { patientId: admission.patientId }).getOneOrFail();
      const prescriptionRepo = manager.getRepository(Prescription);
      const activePrescriptions = await prescriptionRepo.createQueryBuilder('prescription').setLock('pessimistic_write').where('prescription.patient_id = :patientId', { patientId: admission.patientId }).andWhere('prescription.status = :status', { status: 'active' }).orderBy('prescription.id', 'ASC').getMany();
      const decisions = new Map(summary.medicationReview.map((item) => [item.prescriptionId, item]));
      if (decisions.size !== summary.medicationReview.length || decisions.size !== activePrescriptions.length || activePrescriptions.some((prescription) => !decisions.has(prescription.id))) throw new ValidationError('Review every active prescription exactly once before discharge');
      const homeRepo = manager.getRepository(HomeMedication);
      const activeHomeMedications = await homeRepo.createQueryBuilder('home').setLock('pessimistic_write').where('home.patient_id = :patientId', { patientId: admission.patientId }).andWhere('home.is_current = 1').orderBy('home.id', 'ASC').getMany();
      const homeDecisions = new Map(summary.homeMedicationReview.map((item) => [item.homeMedicationId, item]));
      if (homeDecisions.size !== summary.homeMedicationReview.length || homeDecisions.size !== activeHomeMedications.length || activeHomeMedications.some((home) => !homeDecisions.has(home.id))) throw new ValidationError('Review every current home medication exactly once before discharge');
      const admissionHomeReviews = await manager.getRepository(AdmissionHomeMedicationReview).find({ where: { admissionId: id } });
      const admissionHomeDecisions = new Map(admissionHomeReviews.map((item) => [item.homeMedicationId, item.decision]));
      const bed = await manager.getRepository(Bed).createQueryBuilder('bed').setLock('pessimistic_write').where('bed.id = :id', { id: admission.bedId }).getOne();
      if (!bed) throw new NotFoundError('Bed not found');
      const reviewedAt = new Date();
      const reviewRepo = manager.getRepository(DischargeMedicationReview);
      for (const prescription of activePrescriptions) {
        const decision = decisions.get(prescription.id)!;
        if (decision.decision === 'continue') {
          const medication = prescription.medicationId ? await manager.getRepository(Medication).findOne({ where: { id: prescription.medicationId } }) : null;
          await assertNoRecordedAllergy(manager, admission.patientId, [prescription.medicineName, medication?.brandName, medication?.genericName]);
        }
        await reviewRepo.save(reviewRepo.create({ admissionId: id, prescriptionId: prescription.id, medicineName: prescription.medicineName, dosage: prescription.dosage, frequency: prescription.frequency, route: prescription.route, decision: decision.decision, instructions: decision.decision === 'continue' ? decision.instructions : null, reason: decision.decision === 'stop' ? decision.reason : null, reviewedById: userId, reviewedAt }));
        if (decision.decision === 'stop') { prescription.status = 'stopped'; await prescriptionRepo.save(prescription); }
      }
      const homeReviewRepo = manager.getRepository(DischargeHomeMedicationReview);
      for (const home of activeHomeMedications) {
        const decision = homeDecisions.get(home.id)!;
        if (decision.decision === 'continue') await assertNoRecordedAllergy(manager, admission.patientId, [home.medicineName]);
        const changedFromHoldOrStop = admissionHomeDecisions.get(home.id) === 'hold' || admissionHomeDecisions.get(home.id) === 'stop';
        if (decision.decision === 'continue' && changedFromHoldOrStop && !decision.changeReason) throw new ValidationError(`Explain why ${home.medicineName} is continued after being held or stopped at admission`);
        await homeReviewRepo.save(homeReviewRepo.create({ admissionId: id, homeMedicationId: home.id, medicineName: home.medicineName, dosage: home.dosage, frequency: home.frequency, route: home.route, source: home.source, sourceDetail: home.sourceDetail, decision: decision.decision, instructions: decision.decision === 'continue' ? decision.instructions : null, reason: decision.decision === 'stop' ? decision.reason : null, changeReason: decision.decision === 'continue' && changedFromHoldOrStop ? decision.changeReason ?? null : null, reviewedById: userId, reviewedAt }));
        if (decision.decision === 'stop') { home.isCurrent = false; home.ceasedAt = reviewedAt; home.ceasedById = userId; home.cessationReason = decision.reason; await homeRepo.save(home); }
      }
      // Take-home medicines are checked against the patient's recorded allergies, like any prescription.
      const takeHome = summary.details?.medications ?? [];
      if (takeHome.length) await assertNoRecordedAllergy(manager, admission.patientId, takeHome.map((m) => m.medicineName));
      admission.status = 'discharged'; admission.dischargedAt = reviewedAt; admission.medicationsReviewedAt = reviewedAt; admission.medicationsReviewedById = userId; bed.status = 'available'; admission.dischargeSummary = summary.dischargeSummary; admission.dischargeDiagnosis = summary.dischargeDiagnosis ?? null; admission.dischargeMedications = summary.dischargeMedications ?? null; admission.followUpInstructions = summary.followUpInstructions ?? null; admission.dischargeDetails = summary.details ?? null; admission.dischargedById = userId;
      const pendingHandoffs = await manager.getRepository(NursingHandoff).createQueryBuilder('handoff').setLock('pessimistic_write').where('handoff.admission_id = :admissionId AND handoff.acknowledged_at IS NULL AND handoff.closed_on_discharge_at IS NULL', { admissionId: id }).getMany();
      for (const handoff of pendingHandoffs) {
        handoff.closedOnDischargeAt = reviewedAt; handoff.closedOnDischargeById = userId;
        await manager.getRepository(NursingHandoff).save(handoff);
        await manager.getRepository(PatientAuditLog).save({ patientId: admission.patientId, action: 'nursing_handoff_closed', changedById: userId, changeSummary: `Pending handoff closed on discharge for admission ${admission.admissionNumber}`, beforeData: JSON.stringify({ admissionId: id, handoffId: handoff.id, status: 'pending' }), afterData: JSON.stringify({ admissionId: id, handoffId: handoff.id, status: 'closed_on_discharge' }) });
      }
      await manager.getRepository(Admission).save(admission); await manager.getRepository(Bed).save(bed);
      await manager.getRepository(PatientAuditLog).save({ patientId: admission.patientId, action: 'inpatient_discharged', changedById: userId, changeSummary: `Admission discharged with medication review: ${admission.admissionNumber}`, beforeData: JSON.stringify({ admissionId: id, status: previousStatus }), afterData: JSON.stringify({ admissionId: id, medicationReview: activePrescriptions.map((prescription) => ({ prescriptionId: prescription.id, decision: decisions.get(prescription.id)!.decision })), homeMedicationReview: activeHomeMedications.map((home) => ({ homeMedicationId: home.id, decision: homeDecisions.get(home.id)!.decision })) }) });
      return manager.getRepository(Admission).findOne({ where: { id }, relations: { patient: true, bed: { ward: true }, doctor: true, department: true } });
    });
  },

  /** Correct the printed discharge summary after discharge. The text before the change is kept in the patient's audit log. */
  async updateDischargeSummary(id: number, input: z.infer<typeof dischargeSummaryEditSchema>, userId: number | null) {
    return AppDataSource.transaction(async (manager) => {
      const admission = await manager.getRepository(Admission).createQueryBuilder('admission').setLock('pessimistic_write').where('admission.id = :id', { id }).getOne();
      if (!admission) throw new NotFoundError('Admission not found');
      if (admission.status !== 'discharged') throw new ConflictError('The patient is not discharged yet; fill the summary in the discharge form');
      const takeHome = input.details?.medications ?? [];
      if (takeHome.length) await assertNoRecordedAllergy(manager, admission.patientId, takeHome.map((m) => m.medicineName));
      const snapshot = () => ({ dischargeSummary: admission.dischargeSummary, dischargeDiagnosis: admission.dischargeDiagnosis, dischargeMedications: admission.dischargeMedications, followUpInstructions: admission.followUpInstructions, details: admission.dischargeDetails });
      const before = snapshot();
      admission.dischargeSummary = input.dischargeSummary;
      admission.dischargeDiagnosis = input.dischargeDiagnosis ?? null;
      admission.dischargeMedications = input.dischargeMedications ?? null;
      admission.followUpInstructions = input.followUpInstructions ?? null;
      admission.dischargeDetails = input.details ?? null;
      await manager.getRepository(Admission).save(admission);
      await manager.getRepository(PatientAuditLog).save({ patientId: admission.patientId, action: 'discharge_summary_edited', changedById: userId, changeSummary: `Discharge summary corrected for ${admission.admissionNumber}: ${input.reason}`, beforeData: JSON.stringify(before), afterData: JSON.stringify(snapshot()) });
      return { id: admission.id, admissionNumber: admission.admissionNumber };
    });
  },
};
