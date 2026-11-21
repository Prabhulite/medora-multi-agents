import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { sendCreated, sendSuccess } from '../../shared/utils/response.js';
import { opticianService as svc } from './optician.service.js';
import { opticianSalesService as sales } from './optician-sales.service.js';
import {
  cancelSchema, examListQuerySchema, examinationSchema, idParamSchema, orderListQuerySchema, orderSchema, orderStatusSchema, paymentSchema, productListQuerySchema,
  productSchema, rangeQuerySchema, receiptListQuerySchema, receiptSchema, repairListQuerySchema, repairSchema, repairStatusSchema, updateExaminationSchema, updateProductSchema, updateRepairSchema,
  type ExamListQuery, type OrderListQuery, type ProductListQuery, type ReceiptListQuery, type RepairListQuery,
} from './optician.validators.js';

const VIEW = authorize('optician.view');
const MANAGE = authorize('optician.manage');
const SELL = authorize('optician.sell');
const idParam = validate(idParamSchema, 'params');
const id = (req: { params: Record<string, string> }) => Number(req.params.id);

const router = Router();
router.use(authenticate);

router.get('/suppliers', VIEW, asyncHandler(async (_req, res) => sendSuccess(res, await svc.suppliers())));

router.get('/examinations', VIEW, validate(examListQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await svc.listExaminations(req.query as unknown as ExamListQuery))));
router.get('/examinations/:id', VIEW, idParam, asyncHandler(async (req, res) => sendSuccess(res, await svc.getExamination(id(req)))));
router.post('/examinations', MANAGE, validate(examinationSchema), asyncHandler(async (req, res) => sendCreated(res, await svc.createExamination(req.body, req.user!.id))));
router.patch('/examinations/:id', MANAGE, idParam, validate(updateExaminationSchema), asyncHandler(async (req, res) => sendSuccess(res, await svc.updateExamination(id(req), req.body))));

router.get('/products', VIEW, validate(productListQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await svc.listProducts(req.query as unknown as ProductListQuery))));
router.get('/products/:id', VIEW, idParam, asyncHandler(async (req, res) => sendSuccess(res, await svc.getProduct(id(req)))));
router.post('/products', MANAGE, validate(productSchema), asyncHandler(async (req, res) => sendCreated(res, await svc.createProduct(req.body, req.user!.id))));
router.patch('/products/:id', MANAGE, idParam, validate(updateProductSchema), asyncHandler(async (req, res) => sendSuccess(res, await svc.updateProduct(id(req), req.body))));

router.get('/receipts', VIEW, validate(receiptListQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await svc.listReceipts(req.query as unknown as ReceiptListQuery))));
router.get('/receipts/:id', VIEW, idParam, asyncHandler(async (req, res) => sendSuccess(res, await svc.getReceipt(id(req)))));
router.post('/receipts', MANAGE, validate(receiptSchema), asyncHandler(async (req, res) => sendCreated(res, await svc.createReceipt(req.body, req.user!.id))));

router.get('/orders', VIEW, validate(orderListQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await sales.listOrders(req.query as unknown as OrderListQuery))));
router.get('/orders/:id', VIEW, idParam, asyncHandler(async (req, res) => sendSuccess(res, await sales.getOrder(id(req)))));
router.post('/orders', SELL, validate(orderSchema), asyncHandler(async (req, res) => sendCreated(res, await sales.createOrder(req.body, req.user!.id))));
router.post('/orders/:id/status', SELL, idParam, validate(orderStatusSchema), asyncHandler(async (req, res) => sendSuccess(res, await sales.setOrderStatus(id(req), req.body.status))));
router.post('/orders/:id/cancel', SELL, idParam, validate(cancelSchema), asyncHandler(async (req, res) => sendSuccess(res, await sales.cancelOrder(id(req), req.body, req.user!.id))));
router.post('/orders/:id/payments', SELL, idParam, validate(paymentSchema), asyncHandler(async (req, res) => sendCreated(res, await sales.payOrder(id(req), req.body, req.user!.id))));

router.get('/repairs', VIEW, validate(repairListQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await sales.listRepairs(req.query as unknown as RepairListQuery))));
router.get('/repairs/:id', VIEW, idParam, asyncHandler(async (req, res) => sendSuccess(res, await sales.getRepair(id(req)))));
router.post('/repairs', SELL, validate(repairSchema), asyncHandler(async (req, res) => sendCreated(res, await sales.createRepair(req.body, req.user!.id))));
router.patch('/repairs/:id', SELL, idParam, validate(updateRepairSchema), asyncHandler(async (req, res) => sendSuccess(res, await sales.updateRepair(id(req), req.body))));
router.post('/repairs/:id/status', SELL, idParam, validate(repairStatusSchema), asyncHandler(async (req, res) => sendSuccess(res, await sales.setRepairStatus(id(req), req.body.status))));
router.post('/repairs/:id/cancel', SELL, idParam, validate(cancelSchema), asyncHandler(async (req, res) => sendSuccess(res, await sales.cancelRepair(id(req), req.body, req.user!.id))));
router.post('/repairs/:id/payments', SELL, idParam, validate(paymentSchema), asyncHandler(async (req, res) => sendCreated(res, await sales.payRepair(id(req), req.body, req.user!.id))));

router.get('/reports/sales', VIEW, validate(rangeQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await svc.salesReport(String(req.query.from), String(req.query.to)))));
router.get('/reports/stock', VIEW, asyncHandler(async (_req, res) => sendSuccess(res, await svc.stockReport())));
router.get('/reports/pending', VIEW, asyncHandler(async (_req, res) => sendSuccess(res, await sales.pendingReport())));

export default router;
