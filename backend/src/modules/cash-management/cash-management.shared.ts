import type { EntityManager } from 'typeorm';
import { In } from 'typeorm';
import { AppDataSource } from '../../config/data-source.js';
import { CashDrawer, type CashMethod } from '../../database/entities/CashDrawer.js';
import { CashDrawerLedgerEntry } from '../../database/entities/CashDrawerLedgerEntry.js';
import { User } from '../../database/entities/User.js';
import type { AuthUser } from '../../shared/types/auth.js';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';

export const APPROVE_PERMISSION = 'cash_management.approve';

/** The acting user plus whether they hold approver authority (super admin or cash_management.approve). */
export interface Actor { id: number; canApprove: boolean }
export const actorFrom = (user: AuthUser): Actor => ({ id: user.id, canApprove: user.isSuperAdmin || user.permissions.includes(APPROVE_PERMISSION) });

/** Money is handled in integer paise to avoid floating point drift. */
export const toCents = (value: string | number | null | undefined) => Math.round(Number(value ?? 0) * 100);
export const fromCents = (cents: number) => (cents / 100).toFixed(2);
export const num = (value: string | null | undefined) => (value == null ? null : Number(value));

const balanceKey: Record<CashMethod, 'cashBalance' | 'chequeBalance' | 'cardBalance' | 'slipBalance'> = { cash: 'cashBalance', cheque: 'chequeBalance', card: 'cardBalance', slip: 'slipBalance' };
export const drawerBalance = (drawer: CashDrawer, method: CashMethod) => toCents(drawer[balanceKey[method]]);

export async function lockDrawer(manager: EntityManager, id: number) {
  const drawer = await manager.getRepository(CashDrawer).createQueryBuilder('d').setLock('pessimistic_write').where('d.id = :id', { id }).getOne();
  if (!drawer) throw new NotFoundError('Cash drawer not found');
  return drawer;
}

export async function lockRow<T extends object>(manager: EntityManager, entity: new () => T, id: number, label: string): Promise<T> {
  const row = await manager.getRepository(entity).createQueryBuilder('r').setLock('pessimistic_write').where('r.id = :id', { id }).getOne();
  if (!row) throw new NotFoundError(`${label} not found`);
  return row;
}

export function assertActive(drawer: CashDrawer) {
  if (drawer.status !== 'active') throw new ConflictError(`Drawer ${drawer.code} is inactive`);
}

/** Drawer operations are restricted to the drawer's custodian; approvers may act on any drawer. */
export function assertCustody(drawer: CashDrawer, actor: Actor, action: string) {
  if (drawer.custodianUserId !== actor.id && !actor.canApprove) throw new ForbiddenError(`Only the custodian of drawer ${drawer.code} can ${action}`);
}

export function assertDifferentApprover(requestedBy: number | null, actor: Actor) {
  if (requestedBy != null && requestedBy === actor.id) throw new ConflictError('You cannot approve a request you raised; another approver must decide');
}

export interface LedgerPosting { method: CashMethod; deltaCents: number; sourceType: string; sourceId: number; referenceNo: string; narration: string; userId: number }

/** Applies a signed movement to a locked drawer and appends the ledger entry. Never lets any method balance go negative. */
export async function postLedger(manager: EntityManager, drawer: CashDrawer, p: LedgerPosting) {
  const next = drawerBalance(drawer, p.method) + p.deltaCents;
  if (next < 0) throw new ConflictError(`Insufficient ${p.method} balance in drawer ${drawer.code} (available ${fromCents(drawerBalance(drawer, p.method))})`);
  drawer[balanceKey[p.method]] = fromCents(next);
  await manager.getRepository(CashDrawer).update(drawer.id, { [balanceKey[p.method]]: fromCents(next) });
  await manager.getRepository(CashDrawerLedgerEntry).insert({
    drawerId: drawer.id, method: p.method, amount: fromCents(p.deltaCents), balanceAfter: fromCents(next), sourceType: p.sourceType,
    sourceId: p.sourceId, referenceNo: p.referenceNo, narration: p.narration.slice(0, 255), createdByUserId: p.userId,
  });
}

export async function userNames(ids: Array<number | null | undefined>) {
  const unique = [...new Set(ids.filter((v): v is number => typeof v === 'number'))];
  if (!unique.length) return new Map<number, string>();
  const users = await AppDataSource.getRepository(User).find({ select: { id: true, fullName: true }, where: { id: In(unique) } });
  return new Map(users.map((u) => [u.id, u.fullName]));
}

export async function drawerLabels(ids: Array<number | null | undefined>) {
  const unique = [...new Set(ids.filter((v): v is number => typeof v === 'number'))];
  if (!unique.length) return new Map<number, { code: string; name: string }>();
  const drawers = await AppDataSource.getRepository(CashDrawer).find({ select: { id: true, code: true, name: true }, where: { id: In(unique) } });
  return new Map(drawers.map((d) => [d.id, { code: d.code, name: d.name }]));
}

export async function assertActiveUser(manager: EntityManager, id: number, label = 'User') {
  const user = await manager.getRepository(User).findOne({ select: { id: true, isActive: true, fullName: true }, where: { id } });
  if (!user || !user.isActive) throw new ValidationError(`${label} must be an active user`);
  return user;
}

export const dayStart = (date: string) => `${date} 00:00:00`;
export const nextDay = (date: string) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return `${d.toISOString().slice(0, 10)} 00:00:00`; };
