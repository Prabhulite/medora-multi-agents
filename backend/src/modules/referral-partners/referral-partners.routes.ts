import { Router, type Request } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { ForbiddenError } from '../../shared/errors/AppError.js';
import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { sendCreated, sendSuccess } from '../../shared/utils/response.js';
import { referralPartnersService as service } from './referral-partners.service.js';
import {
  billListQuery, billSchema, bookListQuery, bookStatusSchema, cancelSchema, catalogQuery, commissionDueQuery, creditLimitSchema, depositSchema,
  idParamSchema, noteSchema, outstandingQuery, partnerListQuery, partnerSchema, paymentToPartnerSchema, payoutListQuery, payoutSchema,
  receiptListQuery, referenceBookSchema, refundSchema, reportRangeQuery, statementQuery, updatePartnerSchema,
  type BillListQuery, type ReceiptListQuery,
} from './referral-partners.validators.js';

const VIEW = 'referral_partners.view';
const MANAGE = 'referral_partners.manage';
const FINANCE = 'referral_partners.finance';
const id = (req: Request) => Number(req.params.id);
const q = <T>(req: Request) => req.query as unknown as T;
const hasFinance = (req: Request) => !!req.user && (req.user.isSuperAdmin || req.user.permissions.includes(FINANCE));

const router = Router();
router.use(authenticate);

router.get('/catalog', authorize(VIEW), validate(catalogQuery, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.catalog(q<{ search?: string }>(req).search))));

// Partners (collecting centres, agencies, online booking agents)
router.get('/partners', authorize(VIEW), validate(partnerListQuery, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.listPartners(q(req)))));
router.post('/partners', authorize(MANAGE), validate(partnerSchema), asyncHandler(async (req, res) => {
  if (req.body.creditLimit > 0 && !hasFinance(req)) throw new ForbiddenError(`Setting a credit limit requires ${FINANCE}`);
  sendCreated(res, await service.createPartner(req.body, req.user!.id));
}));
router.get('/partners/:id', authorize(VIEW), validate(idParamSchema, 'params'), asyncHandler(async (req, res) => sendSuccess(res, await service.getPartner(id(req)))));
router.patch('/partners/:id', authorize(MANAGE), validate(idParamSchema, 'params'), validate(updatePartnerSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.updatePartner(id(req), req.body))));
router.patch('/partners/:id/credit-limit', authorize(FINANCE), validate(idParamSchema, 'params'), validate(creditLimitSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.updateCreditLimit(id(req), req.body.creditLimit))));

// Reference books
router.get('/reference-books', authorize(VIEW), validate(bookListQuery, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.listBooks(q(req)))));
router.post('/reference-books', authorize(MANAGE), validate(referenceBookSchema), asyncHandler(async (req, res) => sendCreated(res, await service.createBook(req.body, req.user!.id))));
router.get('/reference-books/:id', authorize(VIEW), validate(idParamSchema, 'params'), asyncHandler(async (req, res) => sendSuccess(res, await service.getBook(id(req)))));
router.patch('/reference-books/:id/status', authorize(MANAGE), validate(idParamSchema, 'params'), validate(bookStatusSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.setBookStatus(id(req), req.body.status))));

// Partner bills
router.get('/bills', authorize(VIEW), validate(billListQuery, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.listBills(q<BillListQuery>(req)))));
router.post('/bills', authorize(MANAGE), validate(billSchema), asyncHandler(async (req, res) => sendCreated(res, await service.createBill(req.body, req.user!.id))));
router.get('/bills/:id', authorize(VIEW), validate(idParamSchema, 'params'), asyncHandler(async (req, res) => sendSuccess(res, await service.getBill(id(req)))));
router.post('/bills/:id/cancel', authorize(MANAGE), validate(idParamSchema, 'params'), validate(cancelSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.cancelBill(id(req), req.body.reason, req.user!.id))));
router.post('/bills/:id/refund', authorize(MANAGE), validate(idParamSchema, 'params'), validate(refundSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.refundBill(id(req), req.body, req.user!.id))));

// Deposits, credit/debit notes, payments to partner
router.get('/receipts', authorize(VIEW), validate(receiptListQuery, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.listReceipts(q<ReceiptListQuery>(req)))));
router.get('/receipts/:id', authorize(VIEW), validate(idParamSchema, 'params'), asyncHandler(async (req, res) => sendSuccess(res, await service.getReceipt(id(req)))));
router.post('/receipts/:id/cancel', authorize(FINANCE), validate(idParamSchema, 'params'), validate(cancelSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.cancelReceipt(id(req), req.body.reason, req.user!.id))));
router.post('/deposits', authorize(MANAGE), validate(depositSchema), asyncHandler(async (req, res) => sendCreated(res, await service.createReceipt('deposit', req.body, req.user!.id))));
router.post('/credit-notes', authorize(FINANCE), validate(noteSchema), asyncHandler(async (req, res) => sendCreated(res, await service.createReceipt('credit_note', req.body, req.user!.id))));
router.post('/debit-notes', authorize(FINANCE), validate(noteSchema), asyncHandler(async (req, res) => sendCreated(res, await service.createReceipt('debit_note', req.body, req.user!.id))));
router.post('/payments-to-partner', authorize(FINANCE), validate(paymentToPartnerSchema), asyncHandler(async (req, res) => sendCreated(res, await service.createReceipt('payment_to_partner', req.body, req.user!.id))));

// Commission payouts
router.get('/commission-payouts', authorize(VIEW), validate(payoutListQuery, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.listPayouts(q<{ partnerId?: number }>(req).partnerId))));
router.post('/commission-payouts', authorize(FINANCE), validate(payoutSchema), asyncHandler(async (req, res) => sendCreated(res, await service.createPayout(req.body, req.user!.id))));

// Reports
router.get('/reports/statement', authorize(VIEW), validate(statementQuery, 'query'), asyncHandler(async (req, res) => {
  const query = q<{ partnerId: number; from?: string; to?: string }>(req);
  sendSuccess(res, await service.statement(query.partnerId, query.from, query.to));
}));
router.get('/reports/outstanding', authorize(VIEW), validate(outstandingQuery, 'query'), asyncHandler(async (req, res) => {
  const query = q<{ type?: string; onlyOutstanding?: string }>(req);
  sendSuccess(res, await service.outstanding(query.type, query.onlyOutstanding === 'true'));
}));
router.get('/reports/bills-by-partner', authorize(VIEW), validate(reportRangeQuery, 'query'), asyncHandler(async (req, res) => {
  const query = q<{ from?: string; to?: string; type?: string }>(req);
  sendSuccess(res, await service.billsByPartner(query.from, query.to, query.type));
}));
router.get('/reports/commission-due', authorize(VIEW), validate(commissionDueQuery, 'query'), asyncHandler(async (req, res) => {
  const query = q<{ partnerId?: number; periodTo?: string }>(req);
  sendSuccess(res, await service.commissionDue(query.partnerId, query.periodTo));
}));

export default router;
