import type { EntityManager } from 'typeorm';
import { AppDataSource } from '../../config/data-source.js';
import { HrEmployee } from '../../database/entities/HrEmployee.js';
import { HrSetting } from '../../database/entities/HrSetting.js';
import { NotFoundError } from '../../shared/errors/AppError.js';

export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const num = (v: string | number | null | undefined) => (v == null ? null : Number(v));
/** 'HH:MM' or 'HH:MM:SS' -> minutes after midnight. */
export const toMinutes = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
export const normTime = (t: string) => (t.length === 5 ? `${t}:00` : t);
export const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
export const inclusiveDays = (from: string, to: string) => dayDiff(from, to) + 1;
export function periodBounds(period: string) {
  const [y, m] = period.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: `${period}-01`, end: `${period}-${String(last).padStart(2, '0')}` };
}
export function overlapDays(from: string, to: string, start: string, end: string) {
  const a = from > start ? from : start; const b = to < end ? to : end;
  return b < a ? 0 : inclusiveDays(a, b);
}
export function isDuplicate(error: unknown) { return (error as { code?: string }).code === 'ER_DUP_ENTRY'; }

export async function loadSettings(manager: EntityManager = AppDataSource.manager) {
  const settings = await manager.getRepository(HrSetting).findOneBy({ id: 1 });
  if (settings) return settings;
  return manager.getRepository(HrSetting).save(manager.getRepository(HrSetting).create({ id: 1, workStartTime: '08:00:00', workEndTime: '17:00:00', lateGraceMinutes: 10, earlyGraceMinutes: 0, noPayDivisor: 30, updatedByUserId: null }));
}

export async function findEmployee(id: number, manager: EntityManager = AppDataSource.manager, lock = false) {
  const qb = manager.getRepository(HrEmployee).createQueryBuilder('e').where('e.id = :id', { id });
  if (lock) qb.setLock('pessimistic_write');
  const employee = await qb.getOne();
  if (!employee) throw new NotFoundError('Employee not found');
  return employee;
}
