import { Router, type Request } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { sendCreated, sendSuccess } from '../../shared/utils/response.js';
import { actorFrom } from './cash-management.shared.js';
import { cashManagementService as service } from './cash-management.service.js';
import { pettyCashService as petty } from './petty-cash.service.js';
import {
  adjustmentSchema, cashTxnSchema, drawerSchema, handoverSchema, idParamSchema, ledgerQuerySchema, listQuerySchema, noteSchema, payVoucherSchema,
  reasonSchema, reportRangeSchema, returnVoucherSchema, transferSchema, updateDrawerSchema, voucherSchema,
  type LedgerQuery, type ListQuery, type ReportRange,
} from './cash-management.validators.js';

const VIEW = 'cash_management.view';
const OPERATE = 'cash_management.operate';
const APPROVE = 'cash_management.approve';
const id = (req: Request) => Number(req.params.id);
const actor = (req: Request) => actorFrom(req.user!);
const params = validate(idParamSchema, 'params');
const listQuery = validate(listQuerySchema, 'query');
const q = <T>(req: Request) => req.query as unknown as T;

const router = Router();
router.use(authenticate);

router.get('/users', authorize(VIEW), asyncHandler(async (_req, res) => sendSuccess(res, await service.listUsers())));

// Drawers and custody handover
router.get('/drawers', authorize(VIEW), asyncHandler(async (_req, res) => sendSuccess(res, await service.listDrawers())));
router.post('/drawers', authorize(APPROVE), validate(drawerSchema), asyncHandler(async (req, res) => sendCreated(res, await service.createDrawer(req.body, req.user!.id))));
router.get('/drawers/:id', authorize(VIEW), params, asyncHandler(async (req, res) => sendSuccess(res, await service.getDrawer(id(req)))));
router.patch('/drawers/:id', authorize(APPROVE), params, validate(updateDrawerSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.updateDrawer(id(req), req.body))));
router.post('/drawers/:id/handover', authorize(OPERATE), params, validate(handoverSchema), asyncHandler(async (req, res) => sendCreated(res, await service.handover(id(req), req.body, actor(req)))));
router.get('/handovers', authorize(VIEW), listQuery, asyncHandler(async (req, res) => sendSuccess(res, await service.listHandovers(q<ListQuery>(req)))));

// Cash in / cash out
router.get('/transactions', authorize(VIEW), listQuery, asyncHandler(async (req, res) => sendSuccess(res, await service.listTransactions(q<ListQuery>(req)))));
router.post('/transactions', authorize(OPERATE), validate(cashTxnSchema), asyncHandler(async (req, res) => sendCreated(res, await service.createTransaction(req.body, actor(req)))));
router.get('/transactions/:id', authorize(VIEW), params, asyncHandler(async (req, res) => sendSuccess(res, await service.getTransaction(id(req)))));
router.post('/transactions/:id/cancel', authorize(OPERATE), params, validate(reasonSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.cancelTransaction(id(req), req.body.reason, actor(req)))));
router.post('/transactions/:id/cancel/approve', authorize(APPROVE), params, asyncHandler(async (req, res) => sendSuccess(res, await service.approveTransactionCancel(id(req), actor(req)))));
router.post('/transactions/:id/cancel/reject', authorize(APPROVE), params, validate(noteSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.rejectTransactionCancel(id(req), req.body.note, actor(req)))));

// Drawer adjustments
router.get('/adjustments', authorize(VIEW), listQuery, asyncHandler(async (req, res) => sendSuccess(res, await service.listAdjustments(q<ListQuery>(req)))));
router.post('/adjustments', authorize(OPERATE), validate(adjustmentSchema), asyncHandler(async (req, res) => sendCreated(res, await service.createAdjustment(req.body, actor(req)))));
router.post('/adjustments/:id/approve', authorize(APPROVE), params, asyncHandler(async (req, res) => sendSuccess(res, await service.approveAdjustment(id(req), actor(req)))));
router.post('/adjustments/:id/reject', authorize(APPROVE), params, validate(noteSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.rejectAdjustment(id(req), req.body.note, actor(req)))));

// Fund transfers between drawers
router.get('/transfers', authorize(VIEW), listQuery, asyncHandler(async (req, res) => sendSuccess(res, await service.listTransfers(q<ListQuery>(req)))));
router.post('/transfers', authorize(OPERATE), validate(transferSchema), asyncHandler(async (req, res) => sendCreated(res, await service.createTransfer(req.body, actor(req)))));
router.post('/transfers/:id/receive', authorize(OPERATE), params, asyncHandler(async (req, res) => sendSuccess(res, await service.receiveTransfer(id(req), actor(req)))));
router.post('/transfers/:id/cancel', authorize(OPERATE), params, validate(reasonSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.cancelTransfer(id(req), req.body.reason, actor(req)))));

// Petty cash vouchers
router.get('/petty-cash', authorize(VIEW), listQuery, asyncHandler(async (req, res) => sendSuccess(res, await petty.list(q<ListQuery>(req)))));
router.post('/petty-cash', authorize(OPERATE), validate(voucherSchema), asyncHandler(async (req, res) => sendCreated(res, await petty.create(req.body, actor(req)))));
router.get('/petty-cash/:id', authorize(VIEW), params, asyncHandler(async (req, res) => sendSuccess(res, await petty.get(id(req)))));
router.post('/petty-cash/:id/approve', authorize(APPROVE), params, validate(noteSchema), asyncHandler(async (req, res) => sendSuccess(res, await petty.decide(id(req), true, req.body.note, actor(req)))));
router.post('/petty-cash/:id/reject', authorize(APPROVE), params, validate(noteSchema), asyncHandler(async (req, res) => sendSuccess(res, await petty.decide(id(req), false, req.body.note, actor(req)))));
router.post('/petty-cash/:id/pay', authorize(OPERATE), params, validate(payVoucherSchema), asyncHandler(async (req, res) => sendSuccess(res, await petty.pay(id(req), req.body.drawerId, actor(req)))));
router.post('/petty-cash/:id/return', authorize(OPERATE), params, validate(returnVoucherSchema), asyncHandler(async (req, res) => sendSuccess(res, await petty.returnCash(id(req), req.body, actor(req)))));
router.post('/petty-cash/:id/cancel', authorize(OPERATE), params, validate(reasonSchema), asyncHandler(async (req, res) => sendSuccess(res, await petty.requestCancel(id(req), req.body.reason, actor(req)))));
router.post('/petty-cash/:id/cancel/approve', authorize(APPROVE), params, asyncHandler(async (req, res) => sendSuccess(res, await petty.decideCancel(id(req), true, null, actor(req)))));
router.post('/petty-cash/:id/cancel/reject', authorize(APPROVE), params, validate(noteSchema), asyncHandler(async (req, res) => sendSuccess(res, await petty.decideCancel(id(req), false, req.body.note, actor(req)))));

// Reports
router.get('/reports/drawer-ledger', authorize(VIEW), validate(ledgerQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.drawerLedger(q<LedgerQuery>(req)))));
router.get('/reports/petty-cash-by-category', authorize(VIEW), validate(reportRangeSchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await petty.byCategory(q<ReportRange>(req)))));
router.get('/reports/cash-summary', authorize(VIEW), validate(reportRangeSchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.summary(q<ReportRange>(req)))));
router.get('/reports/open-items', authorize(VIEW), asyncHandler(async (_req, res) => sendSuccess(res, await service.openItems())));

export default router;
