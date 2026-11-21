import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize, authorizeAny } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { sendCreated, sendSuccess } from '../../shared/utils/response.js';
import { queueTokensService as service } from './queue-tokens.service.js';
import {
  callNextSchema, callTokenSchema, cancelTokenSchema, counterSchema, displayParamSchema, idParamSchema, issueTokenSchema, reportQuerySchema,
  servicePointListQuerySchema, servicePointSchema, tokenListQuerySchema, transferTokenSchema, updateCounterSchema, updateServicePointSchema,
  type ReportQuery, type TokenListQuery,
} from './queue-tokens.validators.js';

const router = Router();
router.use(authenticate);
const id = (v: unknown) => Number(v);

// Service points and counters
router.get('/service-points', authorize('queue.view'), validate(servicePointListQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.listServicePoints(req.query.includeInactive === 'true'))));
router.post('/service-points', authorize('queue.manage'), validate(servicePointSchema), asyncHandler(async (req, res) => sendCreated(res, await service.createServicePoint(req.body, req.user!.id))));
router.patch('/service-points/:id', authorize('queue.manage'), validate(idParamSchema, 'params'), validate(updateServicePointSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.updateServicePoint(id(req.params.id), req.body))));
router.post('/service-points/:id/counters', authorize('queue.manage'), validate(idParamSchema, 'params'), validate(counterSchema), asyncHandler(async (req, res) => sendCreated(res, await service.addCounter(id(req.params.id), req.body))));
router.patch('/counters/:id', authorize('queue.manage'), validate(idParamSchema, 'params'), validate(updateCounterSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.updateCounter(id(req.params.id), req.body))));

// Counter operation
router.post('/counters/:id/call-next', authorize('queue.call'), validate(idParamSchema, 'params'), validate(callNextSchema), asyncHandler(async (req, res) => {
  const token = await service.callNext(id(req.params.id), req.body.completeCurrent, req.user!.id);
  sendSuccess(res, token, token ? `Token ${token.tokenNumber} called` : 'No tokens waiting');
}));

// Tokens
router.get('/tokens', authorize('queue.view'), validate(tokenListQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.listTokens(req.query as unknown as TokenListQuery))));
router.get('/tokens/:id', authorize('queue.view'), validate(idParamSchema, 'params'), asyncHandler(async (req, res) => sendSuccess(res, await service.getToken(id(req.params.id)))));
router.post('/tokens', authorize('queue.issue'), validate(issueTokenSchema), asyncHandler(async (req, res) => sendCreated(res, await service.issue(req.body, req.user!.id))));
router.post('/tokens/:id/call', authorize('queue.call'), validate(idParamSchema, 'params'), validate(callTokenSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.callToken(id(req.params.id), req.body.counterId, req.user!.id))));
for (const action of ['recall', 'start', 'skip', 'requeue', 'complete'] as const) {
  router.post(`/tokens/:id/${action}`, authorize('queue.call'), validate(idParamSchema, 'params'), asyncHandler(async (req, res) => sendSuccess(res, await service.transition(id(req.params.id), action))));
}
router.post('/tokens/:id/transfer', authorize('queue.call'), validate(idParamSchema, 'params'), validate(transferTokenSchema), asyncHandler(async (req, res) => sendCreated(res, await service.transfer(id(req.params.id), req.body, req.user!.id))));
router.post('/tokens/:id/cancel', authorizeAny('queue.issue', 'queue.manage'), validate(idParamSchema, 'params'), validate(cancelTokenSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.cancel(id(req.params.id), req.body.reason, req.user!.id))));

// Display board and reports
router.get('/display/:servicePointCode', authorize('queue.view'), validate(displayParamSchema, 'params'), asyncHandler(async (req, res) => sendSuccess(res, await service.display(String(req.params.servicePointCode)))));
router.get('/reports/daily', authorize('queue.view'), validate(reportQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.dailyReport(req.query as unknown as ReportQuery))));

export default router;
