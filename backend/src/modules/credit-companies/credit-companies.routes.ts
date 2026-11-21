import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { sendCreated, sendSuccess } from '../../shared/utils/response.js';
import { creditCompaniesReportsService as reports } from './credit-companies-reports.service.js';
import { creditCompaniesService as service } from './credit-companies.service.js';
import {
  adjustmentDecisionSchema, adjustmentListSchema, adjustmentSchema, billListSchema, companyListSchema, companySchema, coverageListSchema, coverageSchema, creditBillSchema,
  historyQuerySchema, idParamSchema, invoiceLookupSchema, reasonSchema, reportQuerySchema, settlementListSchema, settlementSchema, statementQuerySchema, updateCompanySchema, updateCoverageSchema,
} from './credit-companies.validators.js';

const VIEW = 'credit_companies.view';
const MANAGE = 'credit_companies.manage';
const SETTLE = 'credit_companies.settle';
const idOf = (req: { params: Record<string, unknown> }) => Number(req.params.id);
// validate() stores the parsed result back on req.query; read it through this helper for typing.
const q = <T>(req: { query: unknown }) => req.query as T;

const router = Router();
router.use(authenticate);

router.get('/companies', authorize(VIEW), validate(companyListSchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.listCompanies(q(req)))));
router.post('/companies', authorize(MANAGE), validate(companySchema), asyncHandler(async (req, res) => sendCreated(res, await service.createCompany(req.body, req.user!.id))));
router.get('/companies/:id', authorize(VIEW), validate(idParamSchema, 'params'), asyncHandler(async (req, res) => sendSuccess(res, await service.getCompany(idOf(req)))));
router.patch('/companies/:id', authorize(MANAGE), validate(idParamSchema, 'params'), validate(updateCompanySchema), asyncHandler(async (req, res) => sendSuccess(res, await service.updateCompany(idOf(req), req.body))));

router.get('/coverages', authorize(VIEW), validate(coverageListSchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.listCoverages(q(req)))));
router.post('/coverages', authorize(MANAGE), validate(coverageSchema), asyncHandler(async (req, res) => sendCreated(res, await service.createCoverage(req.body, req.user!.id))));
router.patch('/coverages/:id', authorize(MANAGE), validate(idParamSchema, 'params'), validate(updateCoverageSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.updateCoverage(idOf(req), req.body))));

router.get('/invoices', authorize(VIEW), validate(invoiceLookupSchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.lookupInvoices(q(req)))));

router.get('/bills', authorize(VIEW), validate(billListSchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.listBills(q(req)))));
router.post('/bills', authorize(MANAGE), validate(creditBillSchema), asyncHandler(async (req, res) => sendCreated(res, await service.createBill(req.body, req.user!.id))));
router.get('/bills/:id', authorize(VIEW), validate(idParamSchema, 'params'), asyncHandler(async (req, res) => sendSuccess(res, await service.getBill(idOf(req)))));
router.post('/bills/:id/cancel', authorize(MANAGE), validate(idParamSchema, 'params'), validate(reasonSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.cancelBill(idOf(req), req.body.reason, req.user!.id))));

router.get('/settlements', authorize(VIEW), validate(settlementListSchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.listSettlements(q(req)))));
router.post('/settlements', authorize(MANAGE), validate(settlementSchema), asyncHandler(async (req, res) => sendCreated(res, await service.createSettlement(req.body, req.user!.id))));
router.get('/settlements/:id', authorize(VIEW), validate(idParamSchema, 'params'), asyncHandler(async (req, res) => sendSuccess(res, await service.getSettlement(idOf(req)))));
router.post('/settlements/:id/realize', authorize(SETTLE), validate(idParamSchema, 'params'), asyncHandler(async (req, res) => sendSuccess(res, await service.realizeSettlement(idOf(req)))));
router.post('/settlements/:id/cancel', authorize(SETTLE), validate(idParamSchema, 'params'), validate(reasonSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.cancelSettlement(idOf(req), req.body.reason, req.user!.id))));

router.get('/adjustments', authorize(VIEW), validate(adjustmentListSchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.listAdjustments(q(req)))));
router.post('/adjustments', authorize(MANAGE), validate(adjustmentSchema), asyncHandler(async (req, res) => sendCreated(res, await service.requestAdjustment(req.body, req.user!.id))));
router.post('/adjustments/:id/decision', authorize(SETTLE), validate(idParamSchema, 'params'), validate(adjustmentDecisionSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.decideAdjustment(idOf(req), req.body, req.user!.id))));

router.get('/reports/dues', authorize(VIEW), validate(reportQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await reports.dues(q(req)))));
router.get('/reports/aging', authorize(VIEW), validate(reportQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await reports.aging(q(req)))));
router.get('/reports/statement', authorize(VIEW), validate(statementQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await reports.statement(q(req)))));
router.get('/reports/settlements', authorize(VIEW), validate(historyQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await reports.settlementHistory(q(req)))));

export default router;
