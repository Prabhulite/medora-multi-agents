import { Router, type Request } from 'express';
import { z } from 'zod';
import { AppDataSource } from '../../config/data-source.js';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { ForbiddenError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { sendCreated, sendSuccess } from '../../shared/utils/response.js';
import { buildReportQuery, datasetFor, DATASETS, ReportError, toCsv, type ReportDefinition } from './report-datasets.js';

const REPORTS = 'operations.view';

const definitionSchema = z.object({
  dataset: z.string().trim().max(40),
  columns: z.array(z.string().max(40)).max(25).default([]),
  groupBy: z.array(z.string().max(40)).max(2).default([]),
  aggregates: z.array(z.object({ fn: z.enum(['count', 'sum', 'avg', 'min', 'max']), field: z.string().max(40).optional() })).max(6).default([]),
  filters: z.array(z.object({ field: z.string().max(40), op: z.enum(['eq', 'neq', 'contains', 'gte', 'lte']), value: z.string().max(200) })).max(10).default([]),
  from: z.string().max(10).nullable().optional(),
  to: z.string().max(10).nullable().optional(),
  sort: z.object({ key: z.string().max(10), dir: z.enum(['asc', 'desc']) }).nullable().optional(),
  limit: z.number().int().min(1).max(5000).optional(),
});
const saveSchema = z.object({ name: z.string().trim().min(2).max(120), isShared: z.boolean().default(false), definition: definitionSchema });
const idParam = z.object({ id: z.coerce.number().int().positive() });

function canUse(req: Request, permission: string) {
  const user = req.user!;
  return Boolean(user.isSuperAdmin || user.permissions?.includes(permission));
}

/** Runs a definition the user is allowed to see (each dataset has its own permission, e.g. bills need billing.view). */
async function run(req: Request, def: ReportDefinition) {
  let ds;
  try { ds = datasetFor(def.dataset); } catch (e) { throw new ValidationError((e as Error).message); }
  if (!canUse(req, ds.permission)) throw new ForbiddenError(`You do not have access to ${ds.label}`);
  let built;
  try { built = buildReportQuery(def); } catch (e) { if (e instanceof ReportError) throw new ValidationError(e.message); throw e; }
  const rows: Array<Record<string, unknown>> = await AppDataSource.query(built.sql, built.params);
  let totals: { rows: number; sums: Record<string, number> } | null = null;
  if (built.totalsSql) {
    const [t] = await AppDataSource.query(built.totalsSql, built.params);
    totals = { rows: Number(t.n), sums: Object.fromEntries(built.totalsColumns.map((c) => [c.key, Number(t[c.key] ?? 0)])) };
  }
  const numeric = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  const clean = rows.map((r) => Object.fromEntries(built.columns.map((c) => [c.key, c.type === 'number' || c.type === 'money' ? numeric(r[c.key]) : r[c.key] instanceof Date ? (r[c.key] as Date).toISOString().slice(0, 10) : r[c.key] ?? null])));
  return { dataset: ds.key, columns: built.columns, rows: clean, totals, truncated: totals ? totals.rows > clean.length : clean.length >= (def.limit ?? 1000) };
}

const router = Router();
router.use(authenticate);

/** Datasets and fields this user may report on. */
router.get('/datasets', authorize(REPORTS), asyncHandler(async (req, res) => sendSuccess(res, DATASETS.filter((d) => canUse(req, d.permission)).map((d) => ({
  key: d.key, label: d.label, dateLabel: d.dateLabel, defaultColumns: d.defaultColumns,
  fields: d.fields.map((f) => ({ key: f.key, label: f.label, type: f.type, group: Boolean(f.group) })),
})))));

router.post('/run', authorize(REPORTS), validate(definitionSchema), asyncHandler(async (req, res) => sendSuccess(res, await run(req, req.body))));

router.post('/export', authorize(REPORTS), validate(definitionSchema), asyncHandler(async (req, res) => {
  const result = await run(req, { ...req.body, limit: 5000 });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="medora-${result.dataset}-report.csv"`);
  res.send(toCsv(result.columns, result.rows));
}));

router.get('/saved', authorize(REPORTS), asyncHandler(async (req, res) => {
  const rows = await AppDataSource.query('SELECT r.id, r.name, r.dataset, r.definition, r.is_shared, r.created_by_id, u.full_name AS owner, r.updated_at FROM saved_reports r LEFT JOIN users u ON u.id = r.created_by_id WHERE r.created_by_id = ? OR r.is_shared = 1 ORDER BY r.name', [req.user!.id]);
  return sendSuccess(res, rows
    .filter((r: { dataset: string }) => { try { return canUse(req, datasetFor(r.dataset).permission); } catch { return false; } })
    .map((r: Record<string, any>) => ({ id: Number(r.id), name: r.name, dataset: r.dataset, definition: typeof r.definition === 'string' ? JSON.parse(r.definition) : r.definition, isShared: Boolean(Number(r.is_shared)), owner: r.owner, mine: Number(r.created_by_id) === req.user!.id, updatedAt: r.updated_at })));
}));

router.post('/saved', authorize(REPORTS), validate(saveSchema), asyncHandler(async (req, res) => {
  const { name, isShared, definition } = req.body as z.infer<typeof saveSchema>;
  // Check it runs (valid fields, dataset access) before saving it.
  try { buildReportQuery({ ...definition, limit: 1 }); } catch (e) { if (e instanceof ReportError) throw new ValidationError(e.message); throw e; }
  if (!canUse(req, datasetFor(definition.dataset).permission)) throw new ForbiddenError('You do not have access to this dataset');
  const r = await AppDataSource.query('INSERT INTO saved_reports (name, dataset, definition, is_shared, created_by_id) VALUES (?, ?, ?, ?, ?)', [name, definition.dataset, JSON.stringify(definition), isShared ? 1 : 0, req.user!.id]);
  return sendCreated(res, { id: Number(r.insertId), name, dataset: definition.dataset, definition, isShared }, 'Report saved');
}));

router.delete('/saved/:id', authorize(REPORTS), validate(idParam, 'params'), asyncHandler(async (req, res) => {
  const [row] = await AppDataSource.query('SELECT created_by_id FROM saved_reports WHERE id = ?', [Number(req.params.id)]);
  if (!row) throw new NotFoundError('Saved report not found');
  if (Number(row.created_by_id) !== req.user!.id && !req.user!.isSuperAdmin) throw new ForbiddenError('Only the person who saved it can delete it');
  await AppDataSource.query('DELETE FROM saved_reports WHERE id = ?', [Number(req.params.id)]);
  return sendSuccess(res, null, 'Report deleted');
}));

export default router;
