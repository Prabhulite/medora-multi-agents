import { In, type EntityManager } from 'typeorm';
import { AppDataSource } from '../../config/data-source.js';
import { QueueCounter } from '../../database/entities/QueueCounter.js';
import { QueueServicePoint } from '../../database/entities/QueueServicePoint.js';
import { QueueToken, type QueueTokenStatus } from '../../database/entities/QueueToken.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import type {
  CounterInput, CounterUpdate, IssueTokenInput, ReportQuery, ServicePointInput, ServicePointUpdate, TokenListQuery, TransferTokenInput,
} from './queue-tokens.validators.js';

const pointRepo = () => AppDataSource.getRepository(QueueServicePoint);
const counterRepo = () => AppDataSource.getRepository(QueueCounter);
const tokenRepo = () => AppDataSource.getRepository(QueueToken);
const ACTIVE: QueueTokenStatus[] = ['called', 'serving'];

/** Local calendar date (the data source runs with timezone 'local'), used for the daily token reset. */
export function queueToday(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
const isDup = (error: unknown) => (error as { code?: string }).code === 'ER_DUP_ENTRY';

interface PatientBrief { id: number; mrdNumber: string; name: string }
async function patientsById(manager: EntityManager, ids: number[]): Promise<Map<number, PatientBrief>> {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map();
  const rows: Array<{ id: number; mrd_number: string; first_name: string; middle_name: string | null; last_name: string | null }> = await manager.query(
    `SELECT id, mrd_number, first_name, middle_name, last_name FROM patients WHERE id IN (${unique.map(() => '?').join(',')})`, unique,
  );
  return new Map(rows.map((r) => [Number(r.id), { id: Number(r.id), mrdNumber: r.mrd_number, name: [r.first_name, r.middle_name, r.last_name].filter(Boolean).join(' ') }]));
}

async function enrich(manager: EntityManager, tokens: QueueToken[]) {
  if (!tokens.length) return [];
  const points = await manager.getRepository(QueueServicePoint).findBy({ id: In([...new Set(tokens.map((t) => t.servicePointId))]) });
  const counterIds = [...new Set(tokens.map((t) => t.counterId).filter((v): v is number => v != null))];
  const counters = counterIds.length ? await manager.getRepository(QueueCounter).findBy({ id: In(counterIds) }) : [];
  const patients = await patientsById(manager, tokens.map((t) => t.patientId).filter((v): v is number => v != null));
  const pointMap = new Map(points.map((p) => [p.id, p]));
  const counterMap = new Map(counters.map((c) => [c.id, c]));
  return tokens.map((t) => ({
    ...t,
    servicePoint: pointMap.has(t.servicePointId) ? { id: t.servicePointId, code: pointMap.get(t.servicePointId)!.code, name: pointMap.get(t.servicePointId)!.name } : null,
    counterName: t.counterId != null ? counterMap.get(t.counterId)?.name ?? null : null,
    patient: t.patientId != null ? patients.get(t.patientId) ?? null : null,
  }));
}
async function enrichOne(manager: EntityManager, token: QueueToken) { return (await enrich(manager, [token]))[0]; }

async function lockToken(manager: EntityManager, id: number) {
  const token = await manager.getRepository(QueueToken).createQueryBuilder('t').setLock('pessimistic_write').where('t.id = :id', { id }).getOne();
  if (!token) throw new NotFoundError('Token not found');
  return token;
}
async function lockPoint(manager: EntityManager, id: number) {
  const point = await manager.getRepository(QueueServicePoint).createQueryBuilder('sp').setLock('pessimistic_write').where('sp.id = :id', { id }).getOne();
  if (!point) throw new NotFoundError('Service point not found');
  return point;
}
function requireStatus(token: QueueToken, allowed: QueueTokenStatus[], action: string) {
  if (!allowed.includes(token.status)) throw new ConflictError(`Cannot ${action} token ${token.tokenNumber} while it is ${token.status}`);
}

/** Allocates prefix + daily sequence. The upsert takes a row lock held until the surrounding transaction ends. */
async function allocateToken(manager: EntityManager, point: QueueServicePoint, tokenDate: string) {
  await manager.query(
    'INSERT INTO queue_daily_sequences (service_point_id, token_date, last_number) VALUES (?, ?, 1) ON DUPLICATE KEY UPDATE last_number = last_number + 1',
    [point.id, tokenDate],
  );
  const rows: Array<{ n: number }> = await manager.query('SELECT last_number AS n FROM queue_daily_sequences WHERE service_point_id = ? AND token_date = ? FOR UPDATE', [point.id, tokenDate]);
  if (!rows.length) throw new Error('Unable to allocate queue token number');
  const sequenceNo = Number(rows[0].n);
  return { sequenceNo, tokenNumber: `${point.tokenPrefix}${String(sequenceNo).padStart(3, '0')}` };
}

async function assertPatient(manager: EntityManager, patientId: number | null | undefined) {
  if (patientId == null) return;
  const rows: unknown[] = await manager.query('SELECT id FROM patients WHERE id = ?', [patientId]);
  if (!rows.length) throw new ValidationError('Patient not found', { patientId: 'Unknown patient' });
}

async function todayStats(pointIds: number[]) {
  if (!pointIds.length) return new Map<number, { waiting: number; inProgress: number; completed: number; issued: number }>();
  const rows: Array<{ id: number; waiting: string; in_progress: string; completed: string; issued: string }> = await AppDataSource.query(
    `SELECT service_point_id AS id, SUM(status='waiting') AS waiting, SUM(status IN ('called','serving')) AS in_progress, SUM(status='completed') AS completed, COUNT(*) AS issued
     FROM queue_tokens WHERE token_date = ? AND service_point_id IN (${pointIds.map(() => '?').join(',')}) GROUP BY service_point_id`, [queueToday(), ...pointIds],
  );
  return new Map(rows.map((r) => [Number(r.id), { waiting: Number(r.waiting), inProgress: Number(r.in_progress), completed: Number(r.completed), issued: Number(r.issued) }]));
}

export const queueTokensService = {
  // ---------- configuration ----------
  async listServicePoints(includeInactive: boolean) {
    const points = await pointRepo().find({ where: includeInactive ? {} : { isActive: true }, order: { name: 'ASC' }, take: 500 });
    const counters = points.length ? await counterRepo().find({ where: { servicePointId: In(points.map((p) => p.id)) }, order: { name: 'ASC' } }) : [];
    const stats = await todayStats(points.map((p) => p.id));
    return points.map((p) => ({
      ...p,
      counters: counters.filter((c) => c.servicePointId === p.id && (includeInactive || c.isActive)),
      today: stats.get(p.id) ?? { waiting: 0, inProgress: 0, completed: 0, issued: 0 },
    }));
  },
  async createServicePoint(input: ServicePointInput, userId: number) {
    if (await pointRepo().findOneBy({ code: input.code })) throw new ConflictError('Service point code already exists');
    const names = [...new Set((input.counters ?? []).map((n) => n.trim()))];
    try {
      return await AppDataSource.transaction(async (manager) => {
        const point = await manager.getRepository(QueueServicePoint).save(manager.getRepository(QueueServicePoint).create({
          code: input.code, name: input.name, kind: input.kind, tokenPrefix: input.tokenPrefix, isActive: input.isActive, createdByUserId: userId,
        }));
        const counters = names.length ? await manager.getRepository(QueueCounter).save(names.map((name) => manager.getRepository(QueueCounter).create({ servicePointId: point.id, name, isActive: true }))) : [];
        return { ...point, counters };
      });
    } catch (error) { if (isDup(error)) throw new ConflictError('Service point code already exists'); throw error; }
  },
  async updateServicePoint(id: number, input: ServicePointUpdate) {
    const point = await pointRepo().findOneBy({ id });
    if (!point) throw new NotFoundError('Service point not found');
    if (input.isActive === false && point.isActive) {
      const open = await tokenRepo().count({ where: { servicePointId: id, tokenDate: queueToday(), status: In(['waiting', 'called', 'serving']) } });
      if (open > 0) throw new ConflictError(`Service point has ${open} open token(s) today; complete or cancel them first`);
    }
    Object.assign(point, input);
    return pointRepo().save(point);
  },
  async addCounter(servicePointId: number, input: CounterInput) {
    if (!(await pointRepo().findOneBy({ id: servicePointId }))) throw new NotFoundError('Service point not found');
    try { return await counterRepo().save(counterRepo().create({ servicePointId, name: input.name, isActive: input.isActive })); }
    catch (error) { if (isDup(error)) throw new ConflictError('A counter with this name already exists at the service point'); throw error; }
  },
  async updateCounter(id: number, input: CounterUpdate) {
    const counter = await counterRepo().findOneBy({ id });
    if (!counter) throw new NotFoundError('Counter not found');
    if (input.isActive === false && counter.isActive && await tokenRepo().count({ where: { counterId: id, status: In(ACTIVE) } }) > 0) {
      throw new ConflictError('Counter has a token in progress; complete or skip it first');
    }
    Object.assign(counter, input);
    try { return await counterRepo().save(counter); }
    catch (error) { if (isDup(error)) throw new ConflictError('A counter with this name already exists at the service point'); throw error; }
  },

  // ---------- tokens ----------
  async listTokens(query: TokenListQuery) {
    const qb = tokenRepo().createQueryBuilder('t');
    if (query.date || !query.search) qb.andWhere('t.token_date = :date', { date: query.date ?? queueToday() });
    if (query.servicePointId) qb.andWhere('t.service_point_id = :sp', { sp: query.servicePointId });
    if (query.counterId) qb.andWhere('t.counter_id = :counter', { counter: query.counterId });
    if (query.status) qb.andWhere('t.status = :status', { status: query.status });
    if (query.search) {
      const s = `%${query.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      qb.andWhere(`(t.token_number LIKE :s OR t.reference_id LIKE :s OR t.patient_id IN (SELECT p.id FROM patients p WHERE p.mrd_number LIKE :s OR p.first_name LIKE :s OR p.last_name LIKE :s))`, { s });
    }
    const tokens = await qb.orderBy('t.token_date', 'DESC').addOrderBy('t.id', 'ASC').take(500).getMany();
    return enrich(AppDataSource.manager, tokens);
  },
  async getToken(id: number) {
    const token = await tokenRepo().findOneBy({ id });
    if (!token) throw new NotFoundError('Token not found');
    const related = await tokenRepo().find({ where: [{ transferredFromTokenId: id }, ...(token.transferredFromTokenId ? [{ id: token.transferredFromTokenId }] : [])] });
    const enriched = await enrich(AppDataSource.manager, [token, ...related]);
    return {
      ...enriched[0],
      transferredFrom: enriched.slice(1).find((t) => t.id === token.transferredFromTokenId) ?? null,
      transfers: enriched.slice(1).filter((t) => t.transferredFromTokenId === id),
    };
  },
  async issue(input: IssueTokenInput, userId: number) {
    return AppDataSource.transaction(async (manager) => {
      const point = await manager.getRepository(QueueServicePoint).findOneBy({ id: input.servicePointId });
      if (!point) throw new NotFoundError('Service point not found');
      if (!point.isActive) throw new ValidationError('Service point is inactive');
      await assertPatient(manager, input.patientId);
      const tokenDate = queueToday();
      const { sequenceNo, tokenNumber } = await allocateToken(manager, point, tokenDate);
      const repo = manager.getRepository(QueueToken);
      const token = await repo.save(repo.create({
        servicePointId: point.id, tokenDate, sequenceNo, tokenNumber, patientId: input.patientId ?? null,
        referenceType: input.referenceType || null, referenceId: input.referenceId || null, priority: input.priority,
        status: 'waiting', counterId: null, callCount: 0, transferredFromTokenId: null, notes: input.notes || null, issuedByUserId: userId,
      }));
      return enrichOne(manager, token);
    });
  },

  /**
   * Atomically calls the next waiting token for a counter: priority first, then FIFO.
   * The service point row is locked FOR UPDATE so concurrent counters of the same point are serialised
   * and can never receive the same token.
   */
  async callNext(counterId: number, completeCurrent: boolean, userId: number) {
    return AppDataSource.transaction(async (manager) => {
      const counter = await manager.getRepository(QueueCounter).findOneBy({ id: counterId });
      if (!counter) throw new NotFoundError('Counter not found');
      if (!counter.isActive) throw new ConflictError('Counter is inactive');
      const point = await lockPoint(manager, counter.servicePointId);
      if (!point.isActive) throw new ConflictError('Service point is inactive');
      const repo = manager.getRepository(QueueToken);
      const current = await repo.createQueryBuilder('t').setLock('pessimistic_write')
        .where('t.counter_id = :counterId', { counterId }).andWhere('t.status IN (:...active)', { active: ACTIVE }).getMany();
      if (current.length && !completeCurrent) {
        throw new ConflictError(`Counter is still handling ${current.map((t) => t.tokenNumber).join(', ')}; complete it first or call next with completeCurrent`);
      }
      const now = new Date();
      for (const t of current) { t.status = 'completed'; t.completedAt = now; await repo.save(t); }
      const next = await repo.createQueryBuilder('t').setLock('pessimistic_write')
        .where('t.service_point_id = :sp', { sp: point.id }).andWhere('t.token_date = :date', { date: queueToday() }).andWhere("t.status = 'waiting'")
        .orderBy('t.priority', 'DESC') // enum('normal','priority') sorts by index, so DESC puts priority first
        .addOrderBy('t.id', 'ASC').getOne();
      if (!next) return null;
      Object.assign(next, { status: 'called', counterId, calledAt: now, callCount: next.callCount + 1, calledByUserId: userId });
      return enrichOne(manager, await repo.save(next));
    });
  },
  /** Calls a specific waiting or skipped token (out of order) to a counter. */
  async callToken(id: number, counterId: number, userId: number) {
    return AppDataSource.transaction(async (manager) => {
      const counter = await manager.getRepository(QueueCounter).findOneBy({ id: counterId });
      if (!counter) throw new NotFoundError('Counter not found');
      if (!counter.isActive) throw new ConflictError('Counter is inactive');
      const preview = await manager.getRepository(QueueToken).findOneBy({ id });
      if (!preview) throw new NotFoundError('Token not found');
      if (preview.servicePointId !== counter.servicePointId) throw new ValidationError('Counter belongs to a different service point');
      await lockPoint(manager, counter.servicePointId);
      const current = await manager.getRepository(QueueToken).createQueryBuilder('current').setLock('pessimistic_write')
        .where('current.counter_id = :counterId', { counterId }).andWhere('current.status IN (:...active)', { active: ACTIVE }).getOne();
      if (current) throw new ConflictError(`Counter is still handling ${current.tokenNumber}; complete or skip it first`);
      const token = await lockToken(manager, id);
      requireStatus(token, ['waiting', 'skipped'], 'call');
      Object.assign(token, { status: 'called', counterId, calledAt: new Date(), callCount: token.callCount + 1, calledByUserId: userId });
      return enrichOne(manager, await manager.getRepository(QueueToken).save(token));
    });
  },
  async transition(id: number, action: 'recall' | 'start' | 'skip' | 'requeue' | 'complete') {
    return AppDataSource.transaction(async (manager) => {
      const token = await lockToken(manager, id);
      const now = new Date();
      switch (action) {
        case 'recall': requireStatus(token, ['called'], 'recall'); token.callCount += 1; break;
        case 'start': requireStatus(token, ['called'], 'start serving'); token.status = 'serving'; token.servingAt = now; break;
        case 'skip': requireStatus(token, ['called'], 'skip'); token.status = 'skipped'; token.skippedAt = now; break;
        case 'requeue': requireStatus(token, ['skipped'], 'requeue'); token.status = 'waiting'; token.counterId = null; break;
        case 'complete': requireStatus(token, ['called', 'serving'], 'complete'); token.status = 'completed'; token.completedAt = now; break;
      }
      return enrichOne(manager, await manager.getRepository(QueueToken).save(token));
    });
  },
  async cancel(id: number, reason: string, userId: number) {
    return AppDataSource.transaction(async (manager) => {
      const token = await lockToken(manager, id);
      requireStatus(token, ['waiting', 'called', 'skipped'], 'cancel');
      Object.assign(token, { status: 'cancelled', cancelledAt: new Date(), cancelReason: reason, cancelledByUserId: userId });
      return enrichOne(manager, await manager.getRepository(QueueToken).save(token));
    });
  },
  /** Sends the patient on to another service point: the source is completed and a linked waiting token is issued there. */
  async transfer(id: number, input: TransferTokenInput, userId: number) {
    return AppDataSource.transaction(async (manager) => {
      const source = await lockToken(manager, id);
      requireStatus(source, ['called', 'serving', 'completed'], 'transfer');
      if (input.servicePointId === source.servicePointId) throw new ValidationError('Choose a different service point to transfer to');
      const target = await manager.getRepository(QueueServicePoint).findOneBy({ id: input.servicePointId });
      if (!target) throw new NotFoundError('Target service point not found');
      if (!target.isActive) throw new ValidationError('Target service point is inactive');
      const repo = manager.getRepository(QueueToken);
      if (await repo.count({ where: { transferredFromTokenId: id, status: In(['waiting', 'called', 'serving', 'skipped']) } }) > 0) {
        throw new ConflictError('Token already has an open transfer');
      }
      if (source.status !== 'completed') { source.status = 'completed'; source.completedAt = new Date(); await repo.save(source); }
      const tokenDate = queueToday();
      const { sequenceNo, tokenNumber } = await allocateToken(manager, target, tokenDate);
      const created = await repo.save(repo.create({
        servicePointId: target.id, tokenDate, sequenceNo, tokenNumber, patientId: source.patientId, referenceType: source.referenceType, referenceId: source.referenceId,
        priority: input.priority ?? source.priority, status: 'waiting', counterId: null, callCount: 0, transferredFromTokenId: source.id,
        notes: input.notes || source.notes, issuedByUserId: userId,
      }));
      return { source: await enrichOne(manager, source), token: await enrichOne(manager, created) };
    });
  },

  // ---------- display board ----------
  async display(servicePointCode: string) {
    const point = await pointRepo().findOneBy({ code: servicePointCode });
    if (!point) throw new NotFoundError('Service point not found');
    const today = queueToday();
    const counters = await counterRepo().find({ where: { servicePointId: point.id, isActive: true }, order: { name: 'ASC' } });
    const active = await tokenRepo().find({ where: { servicePointId: point.id, tokenDate: today, status: In(ACTIVE) }, order: { calledAt: 'DESC', id: 'DESC' } });
    const waiting = await tokenRepo().createQueryBuilder('t').where('t.service_point_id = :sp', { sp: point.id }).andWhere('t.token_date = :today', { today })
      .andWhere("t.status = 'waiting'").orderBy('t.priority', 'DESC').addOrderBy('t.id', 'ASC').getMany();
    const brief = (t: QueueToken) => ({ id: t.id, tokenNumber: t.tokenNumber, priority: t.priority, status: t.status, calledAt: t.calledAt, callCount: t.callCount, updatedAt: t.updatedAt });
    const latest = active.slice().sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0];
    return {
      servicePoint: { id: point.id, code: point.code, name: point.name, kind: point.kind, isActive: point.isActive },
      nowServing: counters.map((c) => { const t = active.find((x) => x.counterId === c.id); return { counterId: c.id, counterName: c.name, token: t ? brief(t) : null }; }),
      latestCall: latest ? { ...brief(latest), counterName: counters.find((c) => c.id === latest.counterId)?.name ?? null } : null,
      waiting: waiting.slice(0, 20).map(brief),
      waitingCount: waiting.length,
      generatedAt: new Date(),
    };
  },

  // ---------- reports ----------
  async dailyReport(query: ReportQuery) {
    const params: unknown[] = [query.from, query.to];
    let filter = '';
    if (query.servicePointId) { filter = ' AND t.service_point_id = ?'; params.push(query.servicePointId); }
    const minutes = (v: unknown) => (v == null ? null : Math.round((Number(v) / 60) * 10) / 10);
    const pointRows: Array<Record<string, unknown>> = await AppDataSource.query(
      `SELECT sp.id AS servicePointId, sp.code, sp.name, DATE_FORMAT(t.token_date,'%Y-%m-%d') AS day, COUNT(*) AS issued,
         SUM(t.status='completed') AS completed, SUM(t.status='skipped') AS skipped, SUM(t.status='cancelled') AS cancelled,
         SUM(t.status IN ('waiting','called','serving')) AS pending, SUM(t.priority='priority') AS priorityTokens, SUM(t.transferred_from_token_id IS NOT NULL) AS transferredIn,
         AVG(CASE WHEN t.called_at IS NOT NULL THEN TIMESTAMPDIFF(SECOND, t.issued_at, t.called_at) END) AS avgWaitSec,
         MAX(CASE WHEN t.called_at IS NOT NULL THEN TIMESTAMPDIFF(SECOND, t.issued_at, t.called_at) END) AS maxWaitSec,
         AVG(CASE WHEN t.status='completed' AND t.completed_at IS NOT NULL THEN TIMESTAMPDIFF(SECOND, COALESCE(t.serving_at, t.called_at, t.issued_at), t.completed_at) END) AS avgServiceSec
       FROM queue_tokens t JOIN queue_service_points sp ON sp.id = t.service_point_id
       WHERE t.token_date BETWEEN ? AND ?${filter}
       GROUP BY sp.id, sp.code, sp.name, t.token_date ORDER BY t.token_date DESC, sp.name ASC LIMIT 500`, params,
    );
    const counterRows: Array<Record<string, unknown>> = await AppDataSource.query(
      `SELECT sp.id AS servicePointId, sp.name AS servicePointName, c.id AS counterId, c.name AS counterName, DATE_FORMAT(t.token_date,'%Y-%m-%d') AS day,
         COUNT(*) AS called, SUM(t.status='completed') AS completed, SUM(t.status='skipped') AS skipped,
         AVG(CASE WHEN t.status='completed' AND t.completed_at IS NOT NULL THEN TIMESTAMPDIFF(SECOND, COALESCE(t.serving_at, t.called_at, t.issued_at), t.completed_at) END) AS avgServiceSec
       FROM queue_tokens t JOIN queue_service_points sp ON sp.id = t.service_point_id JOIN queue_counters c ON c.id = t.counter_id
       WHERE t.token_date BETWEEN ? AND ?${filter}
       GROUP BY sp.id, sp.name, c.id, c.name, t.token_date ORDER BY t.token_date DESC, sp.name ASC, c.name ASC LIMIT 500`, params,
    );
    return {
      from: query.from, to: query.to,
      byServicePoint: pointRows.map((r) => ({
        servicePointId: Number(r.servicePointId), code: String(r.code), name: String(r.name), day: String(r.day), issued: Number(r.issued), completed: Number(r.completed),
        skipped: Number(r.skipped), cancelled: Number(r.cancelled), pending: Number(r.pending), priorityTokens: Number(r.priorityTokens), transferredIn: Number(r.transferredIn),
        avgWaitMinutes: minutes(r.avgWaitSec), maxWaitMinutes: minutes(r.maxWaitSec), avgServiceMinutes: minutes(r.avgServiceSec),
      })),
      byCounter: counterRows.map((r) => ({
        servicePointId: Number(r.servicePointId), servicePointName: String(r.servicePointName), counterId: Number(r.counterId), counterName: String(r.counterName), day: String(r.day),
        called: Number(r.called), completed: Number(r.completed), skipped: Number(r.skipped), avgServiceMinutes: minutes(r.avgServiceSec),
      })),
    };
  },
};
