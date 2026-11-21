import type { EntityManager } from 'typeorm';
import { AppDataSource } from '../../config/data-source.js';
import { Membership } from '../../database/entities/Membership.js';
import { MembershipDiscountUsage } from '../../database/entities/MembershipDiscountUsage.js';
import { MembershipMember } from '../../database/entities/MembershipMember.js';
import { MembershipRenewal } from '../../database/entities/MembershipRenewal.js';
import { MembershipScheme } from '../../database/entities/MembershipScheme.js';
import { MembershipSchemeDiscount, type MembershipDiscountArea } from '../../database/entities/MembershipSchemeDiscount.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import { nextSequenceNumber } from '../patients/services/number-sequence.service.js';
import type {
  BulkMembersInput, DiscountQuery, DiscountReportQuery, MemberInput, MemberListQuery, MembershipInput, MembershipListQuery, MembershipUpdate,
  RenewInput, RuleInput, SchemeInput, SchemeListQuery, SchemeUpdate, UsageInput, UsageListQuery,
} from './memberships.validators.js';

/** Days before the end date during which an active membership may be renewed. */
export const RENEWAL_WINDOW_DAYS = 60;
const DEFAULT_MAX_MEMBERS = { individual: 1, family: 6, corporate: 100 } as const;
const PATIENT_NAME = "TRIM(CONCAT_WS(' ', p.first_name, p.middle_name, p.last_name))";

const pad = (n: number) => String(n).padStart(2, '0');
export function todayString(date = new Date()): string { return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`; }
function parseDate(value: string) { const [y, m, d] = value.split('-').map(Number); return { y, m, d }; }
function fmtUtc(date: Date) { return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`; }
export function addDays(value: string, days: number): string { const { y, m, d } = parseDate(value); return fmtUtc(new Date(Date.UTC(y, m - 1, d + days))); }
/** Last covered day of a period that starts on `start` and runs for `months` calendar months. */
export function periodEnd(start: string, months: number): string {
  const { y, m, d } = parseDate(start);
  const targetMonthIndex = m - 1 + months;
  const lastDay = new Date(Date.UTC(y, targetMonthIndex + 1, 0)).getUTCDate();
  return addDays(fmtUtc(new Date(Date.UTC(y, targetMonthIndex, Math.min(d, lastDay)))), -1);
}
const daysBetween = (from: string, to: string) => { const a = parseDate(from); const b = parseDate(to); return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86400000); };
const num = (v: unknown) => (v == null ? null : Number(v));
const isDup = (error: unknown) => (error as { code?: string }).code === 'ER_DUP_ENTRY';

const serializeScheme = (s: MembershipScheme) => ({ ...s, fee: Number(s.fee), isActive: Boolean(s.isActive) });
const serializeMembership = (m: Membership) => ({ ...m, feeAmount: Number(m.feeAmount) });
const serializeUsage = (u: MembershipDiscountUsage) => ({ ...u, discountPercent: Number(u.discountPercent), grossAmount: num(u.grossAmount), discountAmount: Number(u.discountAmount) });

/** Marks memberships whose end date has passed as expired and releases their members. */
async function sweepExpired(manager: EntityManager) {
  const today = todayString();
  await manager.query("UPDATE membership_members mm JOIN memberships m ON m.id = mm.membership_id SET mm.status = 'inactive', mm.ended_on = m.end_date, mm.end_reason = 'Membership expired' WHERE m.status = 'active' AND m.end_date < ? AND mm.status = 'active'", [today]);
  await manager.query("UPDATE memberships SET status = 'expired' WHERE status = 'active' AND end_date < ?", [today]);
}

async function loadRules(manager: EntityManager, schemeIds: number[]) {
  if (!schemeIds.length) return [];
  const rows = await manager.query(`SELECT d.id, d.scheme_id AS schemeId, d.area, d.service_category_id AS serviceCategoryId, sc.name AS serviceCategoryName, d.discount_percent AS discountPercent FROM membership_scheme_discounts d LEFT JOIN service_categories sc ON sc.id = d.service_category_id WHERE d.scheme_id IN (?) ORDER BY FIELD(d.area,'opd','inpatient','pharmacy','laboratory','radiology'), d.service_category_id IS NOT NULL, sc.name`, [schemeIds]);
  return (rows as Array<Record<string, unknown>>).map((r) => ({ id: Number(r.id), schemeId: Number(r.schemeId), area: r.area as MembershipDiscountArea, serviceCategoryId: num(r.serviceCategoryId), serviceCategoryName: (r.serviceCategoryName as string | null) ?? null, discountPercent: Number(r.discountPercent) }));
}

async function replaceRules(manager: EntityManager, schemeId: number, rules: RuleInput[]) {
  const categoryIds = [...new Set(rules.map((r) => r.serviceCategoryId).filter((v): v is number => v != null))];
  if (categoryIds.length) {
    const found = (await manager.query('SELECT id FROM service_categories WHERE id IN (?)', [categoryIds]) as Array<{ id: number }>).map((r) => Number(r.id));
    const missing = categoryIds.filter((id) => !found.includes(id));
    if (missing.length) throw new ValidationError(`Unknown service category id(s): ${missing.join(', ')}`);
  }
  const repo = manager.getRepository(MembershipSchemeDiscount);
  await repo.delete({ schemeId });
  if (rules.length) await repo.insert(rules.map((r) => ({ schemeId, area: r.area, serviceCategoryId: r.serviceCategoryId ?? null, discountPercent: r.discountPercent.toFixed(2) })));
}

async function lockMembership(manager: EntityManager, id: number) {
  const membership = await manager.getRepository(Membership).createQueryBuilder('m').setLock('pessimistic_write').where('m.id = :id', { id }).getOne();
  if (!membership) throw new NotFoundError('Membership not found');
  return membership;
}
async function getScheme(manager: EntityManager, id: number) {
  const scheme = await manager.getRepository(MembershipScheme).findOneBy({ id });
  if (!scheme) throw new NotFoundError('Membership scheme not found');
  return scheme;
}
function assertOpen(m: Membership) {
  if (m.status === 'cancelled') throw new ConflictError('Membership is cancelled');
  if (m.status === 'expired' || m.endDate < todayString()) throw new ConflictError('Membership has expired; renew it first');
}
async function activeElsewhere(manager: EntityManager, patientIds: number[]) {
  if (!patientIds.length) return new Map<number, string>();
  const rows = await manager.query("SELECT mm.patient_id AS patientId, m.membership_number AS membershipNumber FROM membership_members mm JOIN memberships m ON m.id = mm.membership_id WHERE mm.status = 'active' AND mm.patient_id IN (?)", [patientIds]) as Array<{ patientId: number; membershipNumber: string }>;
  return new Map(rows.map((r) => [Number(r.patientId), r.membershipNumber]));
}
async function existingPatients(manager: EntityManager, ids: number[]) {
  if (!ids.length) return new Set<number>();
  return new Set((await manager.query('SELECT id FROM patients WHERE id IN (?)', [ids]) as Array<{ id: number }>).map((r) => Number(r.id)));
}
async function activeCount(manager: EntityManager, membershipId: number) {
  return manager.getRepository(MembershipMember).countBy({ membershipId, status: 'active' });
}

async function membershipDetail(manager: EntityManager, id: number) {
  const membership = await manager.getRepository(Membership).findOneBy({ id });
  if (!membership) throw new NotFoundError('Membership not found');
  const scheme = await getScheme(manager, membership.schemeId);
  const [primary] = await manager.query(`SELECT p.id, p.mrd_number AS mrdNumber, ${PATIENT_NAME} AS fullName, p.gender, DATE_FORMAT(p.date_of_birth,'%Y-%m-%d') AS dateOfBirth FROM patients p WHERE p.id = ?`, [membership.primaryPatientId]);
  const members = await manager.query(`SELECT mm.id, mm.patient_id AS patientId, p.mrd_number AS mrdNumber, ${PATIENT_NAME} AS fullName, p.gender, mm.relation, mm.status, DATE_FORMAT(mm.joined_on,'%Y-%m-%d') AS joinedOn, DATE_FORMAT(mm.ended_on,'%Y-%m-%d') AS endedOn, mm.end_reason AS endReason FROM membership_members mm JOIN patients p ON p.id = mm.patient_id WHERE mm.membership_id = ? ORDER BY mm.status = 'active' DESC, mm.relation = 'self' DESC, mm.id`, [id]);
  const renewals = (await manager.getRepository(MembershipRenewal).find({ where: { membershipId: id }, order: { id: 'DESC' } })).map((r) => ({ ...r, feeAmount: Number(r.feeAmount) }));
  const [usage] = await manager.query("SELECT COUNT(*) AS count, COALESCE(SUM(discount_amount),0) AS total FROM membership_discount_usages WHERE membership_id = ? AND status = 'recorded'", [id]);
  return {
    ...serializeMembership(membership),
    scheme: { ...serializeScheme(scheme), rules: await loadRules(manager, [scheme.id]) },
    primaryPatient: primary ?? null,
    members: (members as Array<Record<string, unknown>>).map((m) => ({ ...m, id: Number(m.id), patientId: Number(m.patientId) })),
    activeMemberCount: (members as Array<{ status: string }>).filter((m) => m.status === 'active').length,
    renewals,
    discountUsage: { count: Number(usage.count), total: Number(usage.total) },
  };
}

/** Returns the discount a patient's active membership gives for a billing area (and optional service category). Billing may import this directly. */
export async function membershipDiscountFor(patientId: number, area: MembershipDiscountArea, serviceCategoryId?: number | null, manager: EntityManager = AppDataSource.manager) {
  const today = todayString();
  const [row] = await manager.query(`SELECT m.id, m.membership_number AS membershipNumber, m.scheme_id AS schemeId, s.code AS schemeCode, s.name AS schemeName, s.kind, DATE_FORMAT(m.start_date,'%Y-%m-%d') AS startDate, DATE_FORMAT(m.end_date,'%Y-%m-%d') AS endDate, mm.relation, mm.id AS memberId FROM membership_members mm JOIN memberships m ON m.id = mm.membership_id JOIN membership_schemes s ON s.id = m.scheme_id WHERE mm.patient_id = ? AND mm.status = 'active' AND m.status = 'active' AND m.start_date <= ? AND m.end_date >= ? LIMIT 1`, [patientId, today, today]) as Array<Record<string, unknown>>;
  const base = { patientId, area, serviceCategoryId: serviceCategoryId ?? null };
  if (!row) return { ...base, eligible: false, discountPercent: 0, ruleSource: 'none' as const, membership: null };
  const rules = await manager.query('SELECT service_category_id AS serviceCategoryId, discount_percent AS discountPercent FROM membership_scheme_discounts WHERE scheme_id = ? AND area = ? AND (service_category_id IS NULL OR service_category_id = ?)', [row.schemeId, area, serviceCategoryId ?? 0]) as Array<{ serviceCategoryId: number | null; discountPercent: string }>;
  const categoryRule = serviceCategoryId ? rules.find((r) => r.serviceCategoryId != null && Number(r.serviceCategoryId) === serviceCategoryId) : undefined;
  const areaRule = rules.find((r) => r.serviceCategoryId == null);
  const rule = categoryRule ?? areaRule;
  const discountPercent = rule ? Number(rule.discountPercent) : 0;
  return {
    ...base,
    eligible: discountPercent > 0,
    discountPercent,
    ruleSource: categoryRule ? 'service_category' as const : areaRule ? 'area' as const : 'none' as const,
    membership: { id: Number(row.id), membershipNumber: row.membershipNumber as string, schemeId: Number(row.schemeId), schemeCode: row.schemeCode as string, schemeName: row.schemeName as string, kind: row.kind as string, startDate: row.startDate as string, endDate: row.endDate as string, relation: row.relation as string, memberId: Number(row.memberId) },
  };
}

export const membershipsService = {
  // ---------- schemes ----------
  async listSchemes(query: SchemeListQuery) {
    const qb = AppDataSource.getRepository(MembershipScheme).createQueryBuilder('s').orderBy('s.name', 'ASC').take(500);
    if (query.active) qb.andWhere('s.isActive = :active', { active: query.active === 'true' });
    if (query.kind) qb.andWhere('s.kind = :kind', { kind: query.kind });
    if (query.search) qb.andWhere('(s.code LIKE :q OR s.name LIKE :q)', { q: `%${query.search}%` });
    const schemes = await qb.getMany();
    const rules = await loadRules(AppDataSource.manager, schemes.map((s) => s.id));
    const counts = schemes.length ? await AppDataSource.query("SELECT scheme_id AS schemeId, COUNT(*) AS c FROM memberships WHERE status = 'active' AND scheme_id IN (?) GROUP BY scheme_id", [schemes.map((s) => s.id)]) as Array<{ schemeId: number; c: number }> : [];
    return schemes.map((s) => ({ ...serializeScheme(s), rules: rules.filter((r) => r.schemeId === s.id), activeMemberships: Number(counts.find((c) => Number(c.schemeId) === s.id)?.c ?? 0) }));
  },
  async getScheme(id: number) {
    const scheme = await getScheme(AppDataSource.manager, id);
    return { ...serializeScheme(scheme), rules: await loadRules(AppDataSource.manager, [id]) };
  },
  async createScheme(input: SchemeInput, userId: number) {
    const id = await AppDataSource.transaction(async (manager) => {
      const repo = manager.getRepository(MembershipScheme);
      if (await repo.findOneBy({ code: input.code })) throw new ConflictError('Scheme code already exists');
      const maxMembers = input.kind === 'individual' ? 1 : input.maxMembers ?? DEFAULT_MAX_MEMBERS[input.kind];
      let saved: MembershipScheme;
      try { saved = await repo.save(repo.create({ code: input.code, name: input.name, kind: input.kind, validityMonths: input.validityMonths, fee: input.fee.toFixed(2), maxMembers, description: input.description || null, isActive: input.isActive, createdByUserId: userId })); }
      catch (error) { if (isDup(error)) throw new ConflictError('Scheme code already exists'); throw error; }
      await replaceRules(manager, saved.id, input.rules);
      return saved.id;
    });
    return this.getScheme(id);
  },
  async updateScheme(id: number, input: SchemeUpdate) {
    await AppDataSource.transaction(async (manager) => {
      const scheme = await manager.getRepository(MembershipScheme).createQueryBuilder('s').setLock('pessimistic_write').where('s.id = :id', { id }).getOne();
      if (!scheme) throw new NotFoundError('Membership scheme not found');
      if (input.maxMembers !== undefined) {
        if (scheme.kind === 'individual' && input.maxMembers !== 1) throw new ValidationError('Individual schemes cover exactly one member');
        await sweepExpired(manager);
        const [row] = await manager.query("SELECT COALESCE(MAX(c), 0) AS largest FROM (SELECT COUNT(*) AS c FROM membership_members mm JOIN memberships m ON m.id = mm.membership_id WHERE m.scheme_id = ? AND m.status = 'active' AND mm.status = 'active' GROUP BY m.id) t", [id]);
        if (Number(row.largest) > input.maxMembers) throw new ConflictError(`An active membership on this scheme already has ${Number(row.largest)} members`);
        scheme.maxMembers = input.maxMembers;
      }
      if (input.name !== undefined) scheme.name = input.name;
      if (input.validityMonths !== undefined) scheme.validityMonths = input.validityMonths;
      if (input.fee !== undefined) scheme.fee = input.fee.toFixed(2);
      if (input.description !== undefined) scheme.description = input.description || null;
      if (input.isActive !== undefined) scheme.isActive = input.isActive;
      await manager.getRepository(MembershipScheme).save(scheme);
      if (input.rules) await replaceRules(manager, id, input.rules);
    });
    return this.getScheme(id);
  },
  async serviceCategories() {
    const rows = await AppDataSource.query('SELECT id, code, name FROM service_categories WHERE is_active = 1 ORDER BY sort_order, name LIMIT 500') as Array<{ id: number; code: string; name: string }>;
    return rows.map((r) => ({ ...r, id: Number(r.id) }));
  },

  // ---------- memberships ----------
  async list(query: MembershipListQuery) {
    await sweepExpired(AppDataSource.manager);
    const where: string[] = [];
    const params: unknown[] = [];
    if (query.status) { where.push('m.status = ?'); params.push(query.status); }
    if (query.kind) { where.push('s.kind = ?'); params.push(query.kind); }
    if (query.schemeId) { where.push('m.scheme_id = ?'); params.push(query.schemeId); }
    if (query.from) { where.push('m.start_date >= ?'); params.push(query.from); }
    if (query.to) { where.push('m.start_date <= ?'); params.push(query.to); }
    if (query.search) { where.push(`(m.membership_number LIKE ? OR m.corporate_name LIKE ? OR p.mrd_number LIKE ? OR ${PATIENT_NAME} LIKE ?)`); const q = `%${query.search}%`; params.push(q, q, q, q); }
    const rows = await AppDataSource.query(`SELECT m.id, m.membership_number AS membershipNumber, m.scheme_id AS schemeId, s.code AS schemeCode, s.name AS schemeName, s.kind, s.max_members AS maxMembers, m.primary_patient_id AS primaryPatientId, p.mrd_number AS primaryMrdNumber, ${PATIENT_NAME} AS primaryPatientName, m.corporate_name AS corporateName, DATE_FORMAT(m.start_date,'%Y-%m-%d') AS startDate, DATE_FORMAT(m.end_date,'%Y-%m-%d') AS endDate, m.status, m.fee_amount AS feeAmount, m.fee_reference AS feeReference, (SELECT COUNT(*) FROM membership_members mm WHERE mm.membership_id = m.id AND mm.status = 'active') AS activeMembers FROM memberships m JOIN membership_schemes s ON s.id = m.scheme_id JOIN patients p ON p.id = m.primary_patient_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY m.id DESC LIMIT 500`, params) as Array<Record<string, unknown>>;
    return rows.map((r) => ({ ...r, id: Number(r.id), schemeId: Number(r.schemeId), maxMembers: Number(r.maxMembers), primaryPatientId: Number(r.primaryPatientId), feeAmount: Number(r.feeAmount), activeMembers: Number(r.activeMembers) }));
  },
  async get(id: number) { return membershipDetail(AppDataSource.manager, id); },
  async forPatient(patientId: number) {
    await sweepExpired(AppDataSource.manager);
    const [row] = await AppDataSource.query("SELECT mm.membership_id AS id FROM membership_members mm WHERE mm.patient_id = ? AND mm.status = 'active' LIMIT 1", [patientId]) as Array<{ id: number }>;
    return row ? membershipDetail(AppDataSource.manager, Number(row.id)) : null;
  },
  async create(input: MembershipInput, userId: number) {
    const id = await AppDataSource.transaction(async (manager) => {
      await sweepExpired(manager);
      const scheme = await getScheme(manager, input.schemeId);
      if (!scheme.isActive) throw new ValidationError('Membership scheme is not active');
      const corporateName = input.corporateName?.trim() || null;
      if (scheme.kind === 'corporate' && !corporateName) throw new ValidationError('Corporate name is required for corporate memberships');
      const patientIds = [input.primaryPatientId, ...input.members.map((m) => m.patientId)];
      if (new Set(patientIds).size !== patientIds.length) throw new ValidationError('A patient can be listed only once');
      if (patientIds.length > scheme.maxMembers) throw new ValidationError(`Scheme allows at most ${scheme.maxMembers} member(s)`);
      const found = await existingPatients(manager, patientIds);
      const missing = patientIds.filter((p) => !found.has(p));
      if (missing.length) throw new ValidationError(`Unknown patient id(s): ${missing.join(', ')}`);
      const conflicts = await activeElsewhere(manager, patientIds);
      if (conflicts.size) throw new ConflictError(`Patient(s) already hold an active membership: ${[...conflicts].map(([p, n]) => `${p} (${n})`).join(', ')}`);
      const startDate = input.startDate ?? todayString();
      const endDate = periodEnd(startDate, scheme.validityMonths);
      if (endDate < todayString()) throw new ValidationError('Start date is too far in the past; the membership would already be expired');
      if (daysBetween(todayString(), startDate) > 90) throw new ValidationError('Start date cannot be more than 90 days in the future');
      const membershipNumber = await nextSequenceNumber(manager, 'MEMBERSHIP', 'MBR');
      const repo = manager.getRepository(Membership);
      const saved = await repo.save(repo.create({ membershipNumber, schemeId: scheme.id, primaryPatientId: input.primaryPatientId, corporateName: scheme.kind === 'corporate' ? corporateName : null, startDate, endDate, status: 'active', feeAmount: (input.feeAmount ?? Number(scheme.fee)).toFixed(2), feeReference: input.feeReference || null, notes: input.notes || null, createdByUserId: userId }));
      const memberRows = [{ patientId: input.primaryPatientId, relation: 'self' as const }, ...input.members];
      try { await manager.getRepository(MembershipMember).insert(memberRows.map((m) => ({ membershipId: saved.id, patientId: m.patientId, relation: m.relation, status: 'active' as const, joinedOn: startDate, createdByUserId: userId }))); }
      catch (error) { if (isDup(error)) throw new ConflictError('A patient already holds an active membership'); throw error; }
      return saved.id;
    });
    return this.get(id);
  },
  async update(id: number, input: MembershipUpdate) {
    await AppDataSource.transaction(async (manager) => {
      const membership = await lockMembership(manager, id);
      if (membership.status === 'cancelled') throw new ConflictError('Cancelled memberships cannot be changed');
      if (input.corporateName !== undefined) {
        const scheme = await getScheme(manager, membership.schemeId);
        const name = input.corporateName?.trim() || null;
        if (scheme.kind !== 'corporate') { if (name) throw new ValidationError('Corporate name applies only to corporate memberships'); }
        else if (!name) throw new ValidationError('Corporate name is required for corporate memberships');
        membership.corporateName = scheme.kind === 'corporate' ? name : null;
      }
      if (input.feeReference !== undefined) membership.feeReference = input.feeReference || null;
      if (input.notes !== undefined) membership.notes = input.notes || null;
      await manager.getRepository(Membership).save(membership);
    });
    return this.get(id);
  },
  async addMember(id: number, input: MemberInput, userId: number) {
    await AppDataSource.transaction(async (manager) => {
      await sweepExpired(manager);
      const membership = await lockMembership(manager, id);
      assertOpen(membership);
      const scheme = await getScheme(manager, membership.schemeId);
      if (!(await existingPatients(manager, [input.patientId])).has(input.patientId)) throw new ValidationError('Patient not found');
      const conflict = (await activeElsewhere(manager, [input.patientId])).get(input.patientId);
      if (conflict) throw new ConflictError(conflict === membership.membershipNumber ? 'Patient is already a member of this membership' : `Patient already holds active membership ${conflict}`);
      if ((await activeCount(manager, id)) >= scheme.maxMembers) throw new ConflictError(`Membership has reached its limit of ${scheme.maxMembers} member(s)`);
      try { await manager.getRepository(MembershipMember).insert({ membershipId: id, patientId: input.patientId, relation: input.relation, status: 'active', joinedOn: todayString(), createdByUserId: userId }); }
      catch (error) { if (isDup(error)) throw new ConflictError('Patient already holds an active membership'); throw error; }
    });
    return this.get(id);
  },
  async removeMember(id: number, memberId: number, reason: string, userId: number) {
    await AppDataSource.transaction(async (manager) => {
      const membership = await lockMembership(manager, id);
      if (membership.status === 'cancelled') throw new ConflictError('Membership is cancelled');
      const repo = manager.getRepository(MembershipMember);
      const member = await repo.findOneBy({ id: memberId, membershipId: id });
      if (!member) throw new NotFoundError('Member not found on this membership');
      if (member.status !== 'active') throw new ConflictError('Member is not active');
      if (member.relation === 'self' || member.patientId === membership.primaryPatientId) throw new ConflictError('The primary member cannot be removed; cancel the membership instead');
      Object.assign(member, { status: 'removed', endedOn: todayString(), endReason: reason, endedByUserId: userId });
      await repo.save(member);
    });
    return this.get(id);
  },
  async bulkAddMembers(id: number, input: BulkMembersInput, userId: number) {
    return AppDataSource.transaction(async (manager) => {
      await sweepExpired(manager);
      const membership = await lockMembership(manager, id);
      assertOpen(membership);
      const scheme = await getScheme(manager, membership.schemeId);
      const ids = input.rows.map((r) => r.patientId).filter((v): v is number => v != null);
      const mrds = input.rows.map((r) => r.mrdNumber).filter((v): v is string => v != null);
      const byId = await existingPatients(manager, ids);
      const byMrd = new Map<string, number>(mrds.length ? (await manager.query('SELECT id, mrd_number AS mrd FROM patients WHERE mrd_number IN (?)', [mrds]) as Array<{ id: number; mrd: string }>).map((r) => [r.mrd.toLowerCase(), Number(r.id)]) : []);
      const resolved = input.rows.map((r) => (r.patientId != null ? (byId.has(r.patientId) ? r.patientId : null) : byMrd.get(r.mrdNumber!.toLowerCase()) ?? null));
      const conflicts = await activeElsewhere(manager, resolved.filter((v): v is number => v != null));
      let capacity = scheme.maxMembers - (await activeCount(manager, id));
      const seen = new Set<number>();
      const results = input.rows.map((row, index) => {
        const patientId = resolved[index];
        const base = { row: index + 1, patientId, mrdNumber: row.mrdNumber ?? null, relation: row.relation };
        let error: string | null = null;
        if (patientId == null) error = 'Patient not found';
        else if (seen.has(patientId)) error = 'Duplicate patient in upload';
        else if (conflicts.has(patientId)) error = conflicts.get(patientId) === membership.membershipNumber ? 'Already a member of this membership' : `Already holds active membership ${conflicts.get(patientId)}`;
        else if (capacity <= 0) error = `Member limit of ${scheme.maxMembers} reached`;
        if (patientId != null) seen.add(patientId);
        if (!error) capacity -= 1;
        return { ...base, status: error ? 'error' as const : 'ok' as const, error };
      });
      const failed = results.filter((r) => r.status === 'error');
      if (failed.length && input.allOrNothing) throw new ValidationError(`Upload rejected: ${failed.length} row(s) have errors (${failed.slice(0, 5).map((f) => `row ${f.row}: ${f.error}`).join('; ')})`, { rows: results });
      const toAdd = results.filter((r) => r.status === 'ok');
      if (toAdd.length) {
        try { await manager.getRepository(MembershipMember).insert(toAdd.map((r) => ({ membershipId: id, patientId: r.patientId!, relation: r.relation, status: 'active' as const, joinedOn: todayString(), createdByUserId: userId }))); }
        catch (error) { if (isDup(error)) throw new ConflictError('A patient in the upload already holds an active membership'); throw error; }
      }
      return { membershipId: id, added: toAdd.length, failed: failed.length, rows: results.map((r) => ({ ...r, status: r.status === 'ok' ? 'added' : 'error' })) };
    });
  },
  async renew(id: number, input: RenewInput, userId: number) {
    const outcome = await AppDataSource.transaction(async (manager) => {
      await sweepExpired(manager);
      const membership = await lockMembership(manager, id);
      if (membership.status === 'cancelled') throw new ConflictError('Cancelled memberships cannot be renewed');
      const scheme = await getScheme(manager, membership.schemeId);
      if (!scheme.isActive) throw new ConflictError('Membership scheme is no longer active');
      const today = todayString();
      const previousEndDate = membership.endDate;
      let newStart: string;
      const skipped: number[] = [];
      if (membership.status === 'active') {
        if (daysBetween(today, membership.endDate) > RENEWAL_WINDOW_DAYS) throw new ConflictError(`Renewal opens ${RENEWAL_WINDOW_DAYS} days before the end date (${membership.endDate})`);
        newStart = addDays(membership.endDate, 1);
      } else {
        newStart = today;
        const memberRepo = manager.getRepository(MembershipMember);
        const lapsed = await memberRepo.find({ where: { membershipId: id, status: 'inactive' }, order: { id: 'ASC' } });
        const conflicts = await activeElsewhere(manager, lapsed.map((m) => m.patientId));
        const primary = lapsed.find((m) => m.relation === 'self');
        if (primary && conflicts.has(primary.patientId)) throw new ConflictError(`Primary member already holds active membership ${conflicts.get(primary.patientId)}`);
        const reactivate = lapsed.filter((m) => m.endReason === 'Membership expired' && !conflicts.has(m.patientId)).slice(0, scheme.maxMembers);
        lapsed.filter((m) => m.endReason === 'Membership expired' && !reactivate.includes(m)).forEach((m) => skipped.push(m.patientId));
        for (const member of reactivate) Object.assign(member, { status: 'active', endedOn: null, endReason: null, endedByUserId: null });
        try { if (reactivate.length) await memberRepo.save(reactivate); }
        catch (error) { if (isDup(error)) throw new ConflictError('A member already holds another active membership'); throw error; }
      }
      const newEnd = periodEnd(newStart, scheme.validityMonths);
      const feeAmount = (input.feeAmount ?? Number(scheme.fee)).toFixed(2);
      Object.assign(membership, { endDate: newEnd, status: 'active', feeAmount, feeReference: input.feeReference || null });
      await manager.getRepository(Membership).save(membership);
      await manager.getRepository(MembershipRenewal).insert({ membershipId: id, previousEndDate, newStartDate: newStart, newEndDate: newEnd, feeAmount, feeReference: input.feeReference || null, renewedByUserId: userId });
      return { skipped };
    });
    return { ...(await this.get(id)), skippedPatientIds: outcome.skipped };
  },
  async cancel(id: number, reason: string, userId: number) {
    await AppDataSource.transaction(async (manager) => {
      const membership = await lockMembership(manager, id);
      if (membership.status === 'cancelled') throw new ConflictError('Membership is already cancelled');
      Object.assign(membership, { status: 'cancelled', cancelReason: reason, cancelledByUserId: userId, cancelledAt: new Date() });
      await manager.getRepository(Membership).save(membership);
      await manager.query("UPDATE membership_members SET status = 'inactive', ended_on = ?, end_reason = 'Membership cancelled', ended_by_user_id = ? WHERE membership_id = ? AND status = 'active'", [todayString(), userId, id]);
    });
    return this.get(id);
  },

  // ---------- members ----------
  async listMembers(query: MemberListQuery) {
    await sweepExpired(AppDataSource.manager);
    const where: string[] = [];
    const params: unknown[] = [];
    if (query.status) { where.push('mm.status = ?'); params.push(query.status); }
    if (query.schemeId) { where.push('m.scheme_id = ?'); params.push(query.schemeId); }
    if (query.search) { where.push(`(m.membership_number LIKE ? OR p.mrd_number LIKE ? OR ${PATIENT_NAME} LIKE ? OR m.corporate_name LIKE ?)`); const q = `%${query.search}%`; params.push(q, q, q, q); }
    const rows = await AppDataSource.query(`SELECT mm.id, mm.membership_id AS membershipId, m.membership_number AS membershipNumber, m.status AS membershipStatus, s.name AS schemeName, s.kind, m.corporate_name AS corporateName, mm.patient_id AS patientId, p.mrd_number AS mrdNumber, ${PATIENT_NAME} AS fullName, mm.relation, mm.status, DATE_FORMAT(mm.joined_on,'%Y-%m-%d') AS joinedOn, DATE_FORMAT(mm.ended_on,'%Y-%m-%d') AS endedOn, DATE_FORMAT(m.end_date,'%Y-%m-%d') AS membershipEndDate FROM membership_members mm JOIN memberships m ON m.id = mm.membership_id JOIN membership_schemes s ON s.id = m.scheme_id JOIN patients p ON p.id = mm.patient_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY mm.id DESC LIMIT 500`, params) as Array<Record<string, unknown>>;
    return rows.map((r) => ({ ...r, id: Number(r.id), membershipId: Number(r.membershipId), patientId: Number(r.patientId) }));
  },

  // ---------- discounts ----------
  async discount(query: DiscountQuery) {
    if (!(await existingPatients(AppDataSource.manager, [query.patientId])).has(query.patientId)) throw new NotFoundError('Patient not found');
    return membershipDiscountFor(query.patientId, query.area, query.serviceCategoryId ?? null);
  },
  async recordUsage(input: UsageInput, userId: number) {
    return AppDataSource.transaction(async (manager) => {
      const [invoice] = await manager.query('SELECT id, patient_id AS patientId, status FROM invoices WHERE id = ? FOR UPDATE', [input.invoiceId]) as Array<{ id: number; patientId: number; status: string }>;
      if (!invoice) throw new ValidationError('Invoice not found');
      if (Number(invoice.patientId) !== input.patientId) throw new ValidationError('Invoice does not belong to this patient');
      if (invoice.status === 'cancelled') throw new ConflictError('Invoice is cancelled');
      const lookup = await membershipDiscountFor(input.patientId, input.area, input.serviceCategoryId ?? null, manager);
      if (!lookup.membership) throw new ValidationError('Patient has no active membership');
      if (!lookup.eligible) throw new ValidationError('The membership scheme gives no discount for this area');
      if (input.grossAmount != null) {
        const maxCents = Math.round(input.grossAmount * lookup.discountPercent);
        if (Math.round(input.discountAmount * 100) > maxCents + 1) throw new ValidationError(`Discount exceeds ${lookup.discountPercent}% of the gross amount`);
      }
      const repo = manager.getRepository(MembershipDiscountUsage);
      try {
        const saved = await repo.save(repo.create({ membershipId: lookup.membership.id, schemeId: lookup.membership.schemeId, patientId: input.patientId, invoiceId: input.invoiceId, area: input.area, serviceCategoryId: input.serviceCategoryId ?? null, discountPercent: lookup.discountPercent.toFixed(2), grossAmount: input.grossAmount == null ? null : input.grossAmount.toFixed(2), discountAmount: input.discountAmount.toFixed(2), appliedOn: input.appliedOn ?? todayString(), status: 'recorded', createdByUserId: userId }));
        return { ...serializeUsage(saved), membershipNumber: lookup.membership.membershipNumber, schemeName: lookup.membership.schemeName };
      } catch (error) { if (isDup(error)) throw new ConflictError('A membership discount is already recorded for this invoice, area and service category'); throw error; }
    });
  },
  async reverseUsage(id: number, reason: string, userId: number) {
    return AppDataSource.transaction(async (manager) => {
      const repo = manager.getRepository(MembershipDiscountUsage);
      const usage = await repo.createQueryBuilder('u').setLock('pessimistic_write').where('u.id = :id', { id }).getOne();
      if (!usage) throw new NotFoundError('Discount usage not found');
      if (usage.status === 'reversed') throw new ConflictError('Discount usage is already reversed');
      Object.assign(usage, { status: 'reversed', reversalReason: reason, reversedByUserId: userId, reversedAt: new Date() });
      return serializeUsage(await repo.save(usage));
    });
  },
  async listUsages(query: UsageListQuery) {
    const where: string[] = [];
    const params: unknown[] = [];
    if (query.from) { where.push('u.applied_on >= ?'); params.push(query.from); }
    if (query.to) { where.push('u.applied_on <= ?'); params.push(query.to); }
    if (query.schemeId) { where.push('u.scheme_id = ?'); params.push(query.schemeId); }
    if (query.area) { where.push('u.area = ?'); params.push(query.area); }
    if (query.invoiceId) { where.push('u.invoice_id = ?'); params.push(query.invoiceId); }
    if (query.status) { where.push('u.status = ?'); params.push(query.status); }
    const rows = await AppDataSource.query(`SELECT u.id, u.membership_id AS membershipId, m.membership_number AS membershipNumber, u.scheme_id AS schemeId, s.name AS schemeName, u.patient_id AS patientId, p.mrd_number AS mrdNumber, ${PATIENT_NAME} AS patientName, u.invoice_id AS invoiceId, i.invoice_number AS invoiceNumber, u.area, u.service_category_id AS serviceCategoryId, sc.name AS serviceCategoryName, u.discount_percent AS discountPercent, u.gross_amount AS grossAmount, u.discount_amount AS discountAmount, DATE_FORMAT(u.applied_on,'%Y-%m-%d') AS appliedOn, u.status, u.reversal_reason AS reversalReason FROM membership_discount_usages u JOIN memberships m ON m.id = u.membership_id JOIN membership_schemes s ON s.id = u.scheme_id JOIN patients p ON p.id = u.patient_id JOIN invoices i ON i.id = u.invoice_id LEFT JOIN service_categories sc ON sc.id = u.service_category_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY u.applied_on DESC, u.id DESC LIMIT 500`, params) as Array<Record<string, unknown>>;
    return rows.map((r) => ({ ...r, id: Number(r.id), membershipId: Number(r.membershipId), schemeId: Number(r.schemeId), patientId: Number(r.patientId), invoiceId: Number(r.invoiceId), serviceCategoryId: num(r.serviceCategoryId), discountPercent: Number(r.discountPercent), grossAmount: num(r.grossAmount), discountAmount: Number(r.discountAmount) }));
  },

  // ---------- reports ----------
  async activeMembersReport() {
    await sweepExpired(AppDataSource.manager);
    const rows = await AppDataSource.query("SELECT s.id AS schemeId, s.code AS schemeCode, s.name AS schemeName, s.kind, s.is_active AS isActive, COUNT(DISTINCT m.id) AS memberships, COUNT(mm.id) AS members, SUM(mm.relation = 'self') AS primaryMembers, SUM(mm.relation <> 'self') AS dependants FROM membership_schemes s LEFT JOIN memberships m ON m.scheme_id = s.id AND m.status = 'active' LEFT JOIN membership_members mm ON mm.membership_id = m.id AND mm.status = 'active' GROUP BY s.id, s.code, s.name, s.kind, s.is_active ORDER BY s.name LIMIT 500") as Array<Record<string, unknown>>;
    const data = rows.map((r) => ({ schemeId: Number(r.schemeId), schemeCode: r.schemeCode as string, schemeName: r.schemeName as string, kind: r.kind as string, isActive: Boolean(Number(r.isActive)), memberships: Number(r.memberships), members: Number(r.members), primaryMembers: Number(r.primaryMembers ?? 0), dependants: Number(r.dependants ?? 0) }));
    return { asOf: todayString(), rows: data, totals: { memberships: data.reduce((a, r) => a + r.memberships, 0), members: data.reduce((a, r) => a + r.members, 0) } };
  },
  async expiringReport(days: number) {
    await sweepExpired(AppDataSource.manager);
    const today = todayString();
    const until = addDays(today, days);
    const rows = await AppDataSource.query(`SELECT m.id, m.membership_number AS membershipNumber, s.name AS schemeName, s.kind, m.corporate_name AS corporateName, p.mrd_number AS primaryMrdNumber, ${PATIENT_NAME} AS primaryPatientName, DATE_FORMAT(m.end_date,'%Y-%m-%d') AS endDate, (SELECT COUNT(*) FROM membership_members mm WHERE mm.membership_id = m.id AND mm.status = 'active') AS activeMembers FROM memberships m JOIN membership_schemes s ON s.id = m.scheme_id JOIN patients p ON p.id = m.primary_patient_id WHERE m.status = 'active' AND m.end_date BETWEEN ? AND ? ORDER BY m.end_date, m.id LIMIT 500`, [today, until]) as Array<Record<string, unknown>>;
    return { from: today, to: until, days, rows: rows.map((r) => ({ ...r, id: Number(r.id), activeMembers: Number(r.activeMembers), daysLeft: daysBetween(today, r.endDate as string) })) };
  },
  async discountReport(query: DiscountReportQuery) {
    const where = ["u.status = 'recorded'", 'u.applied_on BETWEEN ? AND ?'];
    const params: unknown[] = [query.from, query.to];
    if (query.schemeId) { where.push('u.scheme_id = ?'); params.push(query.schemeId); }
    if (query.area) { where.push('u.area = ?'); params.push(query.area); }
    const rows = await AppDataSource.query(`SELECT s.id AS schemeId, s.code AS schemeCode, s.name AS schemeName, u.area, COUNT(*) AS usages, COUNT(DISTINCT u.invoice_id) AS invoices, COUNT(DISTINCT u.patient_id) AS patients, COALESCE(SUM(u.gross_amount),0) AS grossAmount, COALESCE(SUM(u.discount_amount),0) AS discountAmount FROM membership_discount_usages u JOIN membership_schemes s ON s.id = u.scheme_id WHERE ${where.join(' AND ')} GROUP BY s.id, s.code, s.name, u.area ORDER BY s.name, FIELD(u.area,'opd','inpatient','pharmacy','laboratory','radiology')`, params) as Array<Record<string, unknown>>;
    const data = rows.map((r) => ({ schemeId: Number(r.schemeId), schemeCode: r.schemeCode as string, schemeName: r.schemeName as string, area: r.area as MembershipDiscountArea, usages: Number(r.usages), invoices: Number(r.invoices), patients: Number(r.patients), grossAmount: Number(r.grossAmount), discountAmount: Number(r.discountAmount) }));
    const cents = (v: number) => Math.round(v * 100);
    return { from: query.from, to: query.to, rows: data, totals: { usages: data.reduce((a, r) => a + r.usages, 0), grossAmount: data.reduce((a, r) => a + cents(r.grossAmount), 0) / 100, discountAmount: data.reduce((a, r) => a + cents(r.discountAmount), 0) / 100 } };
  },
};
