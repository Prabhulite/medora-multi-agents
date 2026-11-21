import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { sendCreated, sendSuccess } from '../../shared/utils/response.js';
import { medicalCertificatesService as service } from './medical-certificates.service.js';
import {
  certificateListQuerySchema, idParamSchema, issueSchema, previewSchema, revokeSchema,
  templateListQuerySchema, templateSchema, updateTemplateSchema,
} from './medical-certificates.validators.js';

const router = Router();
router.use(authenticate);

router.get('/placeholders', authorize('certificates.view'), asyncHandler(async (_req, res) => sendSuccess(res, service.placeholders())));
router.get('/doctors', authorize('certificates.view'), asyncHandler(async (_req, res) => sendSuccess(res, await service.doctors())));
router.get('/letterhead', authorize('certificates.view'), asyncHandler(async (_req, res) => sendSuccess(res, await service.letterhead())));

router.get('/templates', authorize('certificates.view'), validate(templateListQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.listTemplates(req.query.active as 'true' | 'false' | undefined))));
router.post('/templates', authorize('certificates.manage_templates'), validate(templateSchema), asyncHandler(async (req, res) => sendCreated(res, await service.createTemplate(req.body, req.user!.id))));
router.patch('/templates/:id', authorize('certificates.manage_templates'), validate(idParamSchema, 'params'), validate(updateTemplateSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.updateTemplate(Number(req.params.id), req.body, req.user!.id))));

router.post('/preview', authorize('certificates.issue'), validate(previewSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.preview(req.body))));
router.get('/', authorize('certificates.view'), validate(certificateListQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.list(req.query as never))));
router.post('/', authorize('certificates.issue'), validate(issueSchema), asyncHandler(async (req, res) => sendCreated(res, await service.issue(req.body, req.user!.id))));
router.get('/:id', authorize('certificates.view'), validate(idParamSchema, 'params'), asyncHandler(async (req, res) => sendSuccess(res, await service.get(Number(req.params.id)))));
router.post('/:id/print', authorize('certificates.view'), validate(idParamSchema, 'params'), asyncHandler(async (req, res) => sendSuccess(res, await service.print(Number(req.params.id), req.user!.id))));
router.post('/:id/revoke', authorize('certificates.issue'), validate(idParamSchema, 'params'), validate(revokeSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.revoke(Number(req.params.id), req.body.reason, req.user!.id))));

export default router;
