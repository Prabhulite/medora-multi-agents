import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { sendCreated, sendSuccess } from '../../shared/utils/response.js';
import { tpaService } from './tpa.service.js';
import { DOCUMENT_TYPES, TPA_ACTIONS, TPA_STATUSES } from './tpa-workflow.js';

const VIEW = 'tpa.view';
const MANAGE = 'tpa.manage';
const id = z.coerce.number().int().positive();
const text = (max: number) => z.string().trim().max(max).nullable().optional();
const money = z.number().min(0).max(100_000_000);

const createSchema = z.object({
  patientId: id, admissionId: id.nullable().optional(), companyId: id, coverageId: id.nullable().optional(), tpaName: text(160),
  policyNumber: z.string().trim().min(2).max(120), memberNumber: text(80), diagnosis: z.string().trim().min(2).max(500), plannedTreatment: text(500),
  estimatedAmount: money.optional(), requestedAmount: money.optional(),
});
const updateSchema = z.object({
  tpaName: text(160), policyNumber: z.string().trim().min(2).max(120).optional(), memberNumber: text(80), diagnosis: z.string().trim().min(2).max(500).optional(),
  plannedTreatment: text(500), estimatedAmount: money.optional(), requestedAmount: money.optional(), payerReference: text(120),
});
const listSchema = z.object({ status: z.enum(TPA_STATUSES).optional(), companyId: id.optional(), patientId: id.optional(), admissionId: id.optional(), search: z.string().trim().max(80).optional(), open: z.enum(['1', '0']).optional() });
const actionSchema = z.object({ action: z.enum(TPA_ACTIONS), amount: money.nullable().optional(), note: text(2000), reference: text(120), deductions: money.nullable().optional() });
const documentSchema = z.object({ received: z.boolean(), note: text(500) });
const params = z.object({ id });
const docParams = z.object({ id, type: z.enum(DOCUMENT_TYPES) });

const router = Router();
router.use(authenticate);

router.get('/dashboard', authorize(VIEW), asyncHandler(async (_req, res) => sendSuccess(res, await tpaService.dashboard())));
router.get('/cases', authorize(VIEW), validate(listSchema, 'query'), asyncHandler(async (req, res) => {
  const q = req.query as Record<string, string | undefined>;
  return sendSuccess(res, await tpaService.list({ status: q.status, companyId: q.companyId ? Number(q.companyId) : undefined, patientId: q.patientId ? Number(q.patientId) : undefined, admissionId: q.admissionId ? Number(q.admissionId) : undefined, search: q.search, open: q.open === '1' }));
}));
router.post('/cases', authorize(MANAGE), validate(createSchema), asyncHandler(async (req, res) => sendCreated(res, await tpaService.create(req.body, req.user?.id ?? null), 'TPA case created')));
router.get('/cases/:id', authorize(VIEW), validate(params, 'params'), asyncHandler(async (req, res) => sendSuccess(res, await tpaService.get(Number(req.params.id)))));
router.patch('/cases/:id', authorize(MANAGE), validate(params, 'params'), validate(updateSchema), asyncHandler(async (req, res) => sendSuccess(res, await tpaService.update(Number(req.params.id), req.body, req.user?.id ?? null))));
router.put('/cases/:id/documents/:type', authorize(MANAGE), validate(docParams, 'params'), validate(documentSchema), asyncHandler(async (req, res) => sendSuccess(res, await tpaService.setDocument(Number(req.params.id), req.params.type as (typeof DOCUMENT_TYPES)[number], req.body.received, req.body.note ?? null, req.user?.id ?? null))));
router.post('/cases/:id/actions', authorize(MANAGE), validate(params, 'params'), validate(actionSchema), asyncHandler(async (req, res) => sendSuccess(res, await tpaService.act(Number(req.params.id), req.body, req.user?.id ?? null))));

export default router;
