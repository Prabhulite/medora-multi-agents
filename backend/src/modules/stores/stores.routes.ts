import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize, authorizeAny } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { sendCreated, sendSuccess } from '../../shared/utils/response.js';
import { storeMovementsService as moves } from './stores-movements.service.js';
import { storesService as service } from './stores.service.js';
import {
  adjustmentQuerySchema, adjustmentSchema, cancelSchema, categorySchema, consumptionQuerySchema, grnQuerySchema, grnSchema, idParamSchema, issueQuerySchema,
  issueRequestSchema, issueReturnSchema, issueSchema, itemQuerySchema, itemSchema, ledgerQuerySchema, locationSchema, nearExpiryQuerySchema, purchaseReturnSchema,
  receiveSchema, reorderQuerySchema, reportStockQuerySchema, requestQuerySchema, requestSchema, stockQuerySchema, updateCategorySchema, updateItemSchema, updateLocationSchema,
} from './stores.validators.js';
import { z } from 'zod';

const VIEW = authorize('stores.view');
const MANAGE = authorize('stores.manage');
const APPROVE = authorize('stores.approve');
const REQUEST = authorizeAny('stores.request', 'stores.manage');
const params = validate(idParamSchema, 'params');
const returnQuerySchema = z.object({ from: z.iso.date().optional(), to: z.iso.date().optional(), storeId: z.coerce.number().int().positive().optional() });
const id = (req: { params: Record<string, unknown> }) => Number(req.params.id);

const router = Router();
router.use(authenticate);

router.get('/lookups', authorizeAny('stores.view', 'stores.request'), asyncHandler(async (_req, res) => sendSuccess(res, await service.lookups())));

// Masters
router.get('/locations', VIEW, asyncHandler(async (_req, res) => sendSuccess(res, await service.listLocations())));
router.post('/locations', MANAGE, validate(locationSchema), asyncHandler(async (req, res) => sendCreated(res, await service.createLocation(req.body))));
router.patch('/locations/:id', MANAGE, params, validate(updateLocationSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.updateLocation(id(req), req.body))));
router.get('/categories', VIEW, asyncHandler(async (_req, res) => sendSuccess(res, await service.listCategories())));
router.post('/categories', MANAGE, validate(categorySchema), asyncHandler(async (req, res) => sendCreated(res, await service.createCategory(req.body))));
router.patch('/categories/:id', MANAGE, params, validate(updateCategorySchema), asyncHandler(async (req, res) => sendSuccess(res, await service.updateCategory(id(req), req.body))));
router.get('/items', VIEW, validate(itemQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.listItems(req.query as never))));
router.post('/items', MANAGE, validate(itemSchema), asyncHandler(async (req, res) => sendCreated(res, await service.createItem(req.body))));
router.patch('/items/:id', MANAGE, params, validate(updateItemSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.updateItem(id(req), req.body))));

// Stock
router.get('/stock', VIEW, validate(stockQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.listStock(req.query as never))));

// GRN and purchase returns
router.get('/grns', VIEW, validate(grnQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await moves.listGrns(req.query as never))));
router.get('/grns/:id', VIEW, params, asyncHandler(async (req, res) => sendSuccess(res, await moves.getGrn(id(req)))));
router.post('/grns', MANAGE, validate(grnSchema), asyncHandler(async (req, res) => sendCreated(res, await moves.createGrn(req.body, req.user!.id))));
router.post('/grns/:id/cancel', MANAGE, params, validate(cancelSchema), asyncHandler(async (req, res) => sendSuccess(res, await moves.cancelGrn(id(req), req.body.reason, req.user!.id))));
router.post('/grns/:id/returns', MANAGE, params, validate(purchaseReturnSchema), asyncHandler(async (req, res) => sendCreated(res, await moves.createPurchaseReturn(id(req), req.body, req.user!.id))));
router.get('/purchase-returns', VIEW, validate(returnQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await moves.listReturns('purchase', req.query as never))));
router.get('/issue-returns', VIEW, validate(returnQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await moves.listReturns('issue', req.query as never))));
router.get('/returns/:id', VIEW, params, asyncHandler(async (req, res) => sendSuccess(res, await moves.getReturn(id(req)))));

// Department / sub-store requests
router.get('/requests', authorizeAny('stores.view', 'stores.request'), validate(requestQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await moves.listRequests(req.query as never))));
router.get('/requests/:id', authorizeAny('stores.view', 'stores.request'), params, asyncHandler(async (req, res) => sendSuccess(res, await moves.getRequest(id(req)))));
router.post('/requests', REQUEST, validate(requestSchema), asyncHandler(async (req, res) => sendCreated(res, await moves.createRequest(req.body, req.user!.id))));
router.post('/requests/:id/cancel', REQUEST, params, validate(cancelSchema), asyncHandler(async (req, res) => sendSuccess(res, await moves.cancelRequest(id(req), req.body.reason, req.user!.id))));
router.post('/requests/:id/issue', MANAGE, params, validate(issueRequestSchema), asyncHandler(async (req, res) => sendCreated(res, await moves.issueRequest(id(req), req.body, req.user!.id))));

// Issues and transfers
router.get('/issues', VIEW, validate(issueQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await moves.listIssues(req.query as never))));
router.get('/issues/:id', VIEW, params, asyncHandler(async (req, res) => sendSuccess(res, await moves.getIssue(id(req)))));
router.post('/issues', MANAGE, validate(issueSchema), asyncHandler(async (req, res) => sendCreated(res, await moves.createIssue(req.body, req.user!.id))));
router.post('/issues/:id/receive', MANAGE, params, validate(receiveSchema), asyncHandler(async (req, res) => sendSuccess(res, await moves.receiveTransfer(id(req), req.body.receivedOn, req.user!.id))));
router.post('/issues/:id/cancel', MANAGE, params, validate(cancelSchema), asyncHandler(async (req, res) => sendSuccess(res, await moves.cancelIssue(id(req), req.body.reason, req.user!.id))));
router.post('/issues/:id/returns', MANAGE, params, validate(issueReturnSchema), asyncHandler(async (req, res) => sendCreated(res, await moves.createIssueReturn(id(req), req.body, req.user!.id))));

// Adjustments
router.get('/adjustments', VIEW, validate(adjustmentQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await moves.listAdjustments(req.query as never))));
router.post('/adjustments', APPROVE, validate(adjustmentSchema), asyncHandler(async (req, res) => sendCreated(res, await moves.createAdjustment(req.body, req.user!.id))));

// Reports
router.get('/reports/stock', VIEW, validate(reportStockQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.stockReport(req.query as never))));
router.get('/reports/ledger', VIEW, validate(ledgerQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.ledger(req.query as never))));
router.get('/reports/reorder', VIEW, validate(reorderQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.reorderReport((req.query as { storeId?: number }).storeId))));
router.get('/reports/consumption', VIEW, validate(consumptionQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.consumptionReport(req.query as never))));
router.get('/reports/near-expiry', VIEW, validate(nearExpiryQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.nearExpiryReport(req.query as never))));

export default router;
