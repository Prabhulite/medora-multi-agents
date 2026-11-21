import type { EntityManager } from 'typeorm';
import { ValidationError } from '../../shared/errors/AppError.js';

/** Decimal string/number -> integer paise, avoiding float drift. */
export const cents = (v: string | number | null | undefined) => Math.round(Number(v ?? 0) * 100);
export const fromCents = (c: number) => (c / 100).toFixed(2);
export const num = (v: string | number | null | undefined) => (v == null ? null : Number(v));
export const nullable = (v: string | null | undefined) => (v == null || v === '' ? null : v);
export const todayLocal = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const likeTerm = (s: string) => `%${s.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
export const PATIENT_SEARCH_SQL = "SELECT id FROM patients WHERE mrd_number LIKE :search OR CONCAT_WS(' ', first_name, middle_name, last_name) LIKE :search";

export interface PatientSummary { id: number; mrdNumber: string; name: string; gender: string | null; ageYears: number | null; dateOfBirth: string | null }

export async function patientMap(manager: EntityManager, ids: Array<number | null | undefined>): Promise<Map<number, PatientSummary>> {
  const unique = [...new Set(ids.filter((v): v is number => typeof v === 'number'))];
  const map = new Map<number, PatientSummary>();
  if (!unique.length) return map;
  const rows: Array<{ id: number; mrd_number: string; first_name: string; middle_name: string | null; last_name: string | null; gender: string | null; age_years: number | null; date_of_birth: string | Date | null }> = await manager.query(
    `SELECT id, mrd_number, first_name, middle_name, last_name, gender, age_years, date_of_birth FROM patients WHERE id IN (${unique.map(() => '?').join(',')})`, unique);
  for (const r of rows) {
    const d = r.date_of_birth;
    const dob = d instanceof Date ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : d;
    map.set(Number(r.id), { id: Number(r.id), mrdNumber: r.mrd_number, name: [r.first_name, r.middle_name, r.last_name].filter(Boolean).join(' '), gender: r.gender, ageYears: r.age_years, dateOfBirth: dob });
  }
  return map;
}

export async function userMap(manager: EntityManager, ids: Array<number | null | undefined>): Promise<Map<number, string>> {
  const unique = [...new Set(ids.filter((v): v is number => typeof v === 'number'))];
  const map = new Map<number, string>();
  if (!unique.length) return map;
  const rows: Array<{ id: number; full_name: string }> = await manager.query(`SELECT id, full_name FROM users WHERE id IN (${unique.map(() => '?').join(',')})`, unique);
  for (const r of rows) map.set(Number(r.id), r.full_name);
  return map;
}

export async function assertPatient(manager: EntityManager, patientId: number) {
  const rows: unknown[] = await manager.query('SELECT id FROM patients WHERE id = ?', [patientId]);
  if (!rows.length) throw new ValidationError('Patient not found', { field: 'patientId' });
}

export async function assertUser(manager: EntityManager, userId: number, field: string) {
  const rows: unknown[] = await manager.query('SELECT id FROM users WHERE id = ?', [userId]);
  if (!rows.length) throw new ValidationError('User not found', { field });
}
