import type { EntityManager } from 'typeorm';
import { AppDataSource } from '../../../config/data-source.js';

export interface CurrentAdmission { admissionId: number; admissionNumber: string; wardName: string | null; bedNumber: string | null; admittedAt: string }
export interface LastVisit { visitAt: string; opNumber: string | null; doctorName: string | null }
export interface LastDischarge { admissionNumber: string; dischargedAt: string; diagnosis: string | null }
export interface PatientStatus { currentAdmission: CurrentAdmission | null; lastVisit: LastVisit | null; lastDischarge: LastDischarge | null }

const ACTIVE = "('admitted', 'transferred')";

/** The patient's open admission, if any (admitted or transferred, not yet discharged). */
export async function findCurrentAdmission(manager: EntityManager, patientId: number): Promise<CurrentAdmission | null> {
  const [row] = await manager.query(
    `SELECT a.id, a.admission_number AS admissionNumber, w.name AS wardName, b.number AS bedNumber, a.admitted_at AS admittedAt
     FROM admissions a LEFT JOIN beds b ON b.id = a.bed_id LEFT JOIN wards w ON w.id = b.ward_id
     WHERE a.patient_id = ? AND a.status IN ${ACTIVE} ORDER BY a.id DESC LIMIT 1`, [patientId]);
  return row ? { admissionId: Number(row.id), admissionNumber: row.admissionNumber, wardName: row.wardName, bedNumber: row.bedNumber, admittedAt: new Date(row.admittedAt).toISOString() } : null;
}

/** Admission state, last OP visit and last discharge for many patients at once (for search results). */
export async function patientStatuses(patientIds: number[]): Promise<Map<number, PatientStatus>> {
  const result = new Map<number, PatientStatus>(patientIds.map((id) => [id, { currentAdmission: null, lastVisit: null, lastDischarge: null }]));
  if (!patientIds.length) return result;
  const [current, visits, discharges] = await Promise.all([
    AppDataSource.query(
      `SELECT a.patient_id AS patientId, a.id, a.admission_number AS admissionNumber, w.name AS wardName, b.number AS bedNumber, a.admitted_at AS admittedAt
       FROM admissions a LEFT JOIN beds b ON b.id = a.bed_id LEFT JOIN wards w ON w.id = b.ward_id
       WHERE a.patient_id IN (?) AND a.status IN ${ACTIVE} ORDER BY a.id DESC`, [patientIds]),
    AppDataSource.query(
      `SELECT v.patient_id AS patientId, v.visit_at AS visitAt, v.op_number AS opNumber, d.name AS doctorName
       FROM patient_visits v LEFT JOIN doctor_master d ON d.id = v.doctor_id
       WHERE v.patient_id IN (?) AND v.visit_type = 'OP' AND v.status <> 'cancelled'
         AND v.id = (SELECT v2.id FROM patient_visits v2 WHERE v2.patient_id = v.patient_id AND v2.visit_type = 'OP' AND v2.status <> 'cancelled' ORDER BY v2.visit_at DESC, v2.id DESC LIMIT 1)`, [patientIds]),
    AppDataSource.query(
      `SELECT a.patient_id AS patientId, a.admission_number AS admissionNumber, a.discharged_at AS dischargedAt, a.discharge_diagnosis AS diagnosis
       FROM admissions a
       WHERE a.patient_id IN (?) AND a.status = 'discharged' AND a.discharged_at IS NOT NULL
         AND a.id = (SELECT a2.id FROM admissions a2 WHERE a2.patient_id = a.patient_id AND a2.status = 'discharged' ORDER BY a2.discharged_at DESC, a2.id DESC LIMIT 1)`, [patientIds]),
  ]);
  for (const row of current) {
    const status = result.get(Number(row.patientId));
    if (status && !status.currentAdmission) status.currentAdmission = { admissionId: Number(row.id), admissionNumber: row.admissionNumber, wardName: row.wardName, bedNumber: row.bedNumber, admittedAt: new Date(row.admittedAt).toISOString() };
  }
  for (const row of visits) {
    const status = result.get(Number(row.patientId));
    if (status) status.lastVisit = { visitAt: new Date(row.visitAt).toISOString(), opNumber: row.opNumber, doctorName: row.doctorName };
  }
  for (const row of discharges) {
    const status = result.get(Number(row.patientId));
    if (status) status.lastDischarge = { admissionNumber: row.admissionNumber, dischargedAt: new Date(row.dischargedAt).toISOString(), diagnosis: row.diagnosis ? String(row.diagnosis).slice(0, 160) : null };
  }
  return result;
}

export function admittedMessage(name: string, admission: CurrentAdmission) {
  const place = [admission.wardName, admission.bedNumber && `bed ${admission.bedNumber}`].filter(Boolean).join(', ');
  return `${name} is currently admitted (${admission.admissionNumber}${place ? `, ${place}` : ''}). OP check-in is not allowed until discharge. Add consultations, tests and medicines to the IP bill.`;
}
