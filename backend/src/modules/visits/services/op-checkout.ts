import type { EntityManager } from 'typeorm';
import { Appointment, AppointmentStatusHistory, PatientAuditLog, type PatientVisit } from '../../../database/entities/index.js';

/**
 * Closes an OP visit inside the caller's transaction: stamps the check-out, completes any appointment that was
 * checked in for it and writes the audit entry. Used by reception's check-out and, automatically, when the doctor
 * finishes the consultation. The caller must have locked the visit and checked it is still open.
 */
/** Written on an OP visit that was closed because the patient was admitted; the OPD list hides these except under "Done". */
export const ADMITTED_NOTE = 'Admitted as inpatient';

export async function closeOpVisit(manager: EntityManager, visit: PatientVisit, userId: number | null, summary: string) {
  visit.checkedOutAt = new Date();
  visit.checkedOutById = userId;
  visit.status = 'completed';
  await manager.save(visit);

  const linkedAppointments = await manager.getRepository(Appointment)
    .createQueryBuilder('appointment')
    .where('appointment.visitId = :visitId', { visitId: visit.id })
    .getMany();
  for (const appointment of linkedAppointments) {
    if (appointment.status !== 'checked_in') continue;
    appointment.status = 'completed';
    appointment.updatedById = userId;
    await manager.save(appointment);
    await manager.save(manager.create(AppointmentStatusHistory, {
      appointmentId: appointment.id,
      fromStatus: 'checked_in',
      toStatus: 'completed',
      notes: `OP visit ${visit.opNumber || visit.visitNumber} checked out`,
      changedById: userId,
    }));
  }
  await manager.getRepository(PatientAuditLog).save(manager.create(PatientAuditLog, {
    patientId: visit.patientId,
    action: 'op_checkout',
    changedById: userId,
    changeSummary: summary,
    beforeData: null,
    afterData: JSON.stringify({ visitId: visit.id, appointmentIds: linkedAppointments.map((row) => row.id) }),
  }));
}
