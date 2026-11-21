import type { EntityManager } from 'typeorm';
import { AppDataSource } from '../../config/data-source.js';

export const toCents = (v: string | number) => Math.round(Number(v) * 100);
export const fromCents = (c: number) => (c / 100).toFixed(2);
export const num = (v: string | number | null | undefined) => (v == null ? 0 : Number(v));
export const normTime = (t: string) => (t.length === 5 ? `${t}:00` : t);
export const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const placeholders = (n: number) => Array.from({ length: n }, () => '?').join(',');

export interface DoctorName { id: number; name: string; doctorCode: string }
export interface PatientName { id: number; name: string; mrdNumber: string }

export async function doctorNames(ids: number[], manager: EntityManager = AppDataSource.manager): Promise<Map<number, DoctorName>> {
  const unique = [...new Set(ids)].filter(Boolean);
  if (!unique.length) return new Map();
  const rows: Array<{ id: number; name: string; doctor_code: string }> = await manager.query(`SELECT id, name, doctor_code FROM doctor_master WHERE id IN (${placeholders(unique.length)})`, unique);
  return new Map(rows.map((r) => [Number(r.id), { id: Number(r.id), name: r.name, doctorCode: r.doctor_code }]));
}

export async function patientNames(ids: number[], manager: EntityManager = AppDataSource.manager): Promise<Map<number, PatientName>> {
  const unique = [...new Set(ids)].filter(Boolean);
  if (!unique.length) return new Map();
  const rows: Array<{ id: number; first_name: string; last_name: string | null; mrd_number: string }> = await manager.query(`SELECT id, first_name, last_name, mrd_number FROM patients WHERE id IN (${placeholders(unique.length)})`, unique);
  return new Map(rows.map((r) => [Number(r.id), { id: Number(r.id), name: [r.first_name, r.last_name].filter(Boolean).join(' '), mrdNumber: r.mrd_number }]));
}
