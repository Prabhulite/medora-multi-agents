import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize, authorizeAny } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { sendCreated, sendSuccess } from '../../shared/utils/response.js';
import { channellingService as service } from './channelling.service.js';
import {
  bookingQuerySchema, bookingSchema, cancelBookingSchema, cancelReasonSchema, cancelSessionSchema, dailySummaryQuerySchema, feeEntrySchema, feeQuerySchema,
  feeReportQuerySchema, idParamSchema, markBookingSchema, payoutQuerySchema, payoutSchema, refundBookingSchema, sessionQuerySchema, sessionSchema,
  sessionStatusSchema, settleBookingSchema, transferBookingSchema, updateSessionSchema,
  type BookingQuery, type FeeQuery, type FeeReportQuery, type PayoutQuery, type SessionQuery,
} from './channelling.validators.js';
import { doctorPaymentsService as payments } from './doctor-payments.service.js';

const router = Router();
router.use(authenticate);
const id = (req: { params: Record<string, string> }) => Number(req.params.id);
const params = validate(idParamSchema, 'params');

router.get('/doctors', authorizeAny('channelling.view', 'doctor_payments.view'), asyncHandler(async (_req, res) => sendSuccess(res, await service.doctors())));

// Sessions
router.get('/sessions', authorize('channelling.view'), validate(sessionQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.listSessions(req.query as unknown as SessionQuery))));
router.get('/sessions/:id', authorize('channelling.view'), params, asyncHandler(async (req, res) => sendSuccess(res, await service.getSession(id(req)))));
router.post('/sessions', authorize('channelling.manage'), validate(sessionSchema), asyncHandler(async (req, res) => sendCreated(res, await service.createSession(req.body, req.user!.id))));
router.patch('/sessions/:id', authorize('channelling.manage'), params, validate(updateSessionSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.updateSession(id(req), req.body))));
router.post('/sessions/:id/status', authorize('channelling.manage'), params, validate(sessionStatusSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.setSessionStatus(id(req), req.body.status))));
router.post('/sessions/:id/cancel', authorize('channelling.manage'), params, validate(cancelSessionSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.cancelSession(id(req), req.body.reason, req.user!.id))));

// Bookings
router.get('/bookings', authorize('channelling.view'), validate(bookingQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await service.listBookings(req.query as unknown as BookingQuery))));
router.get('/bookings/:id', authorize('channelling.view'), params, asyncHandler(async (req, res) => sendSuccess(res, await service.getBooking(id(req)))));
router.post('/bookings', authorize('channelling.book'), validate(bookingSchema), asyncHandler(async (req, res) => sendCreated(res, await service.createBooking(req.body, req.user!.id))));
router.post('/bookings/:id/mark', authorize('channelling.book'), params, validate(markBookingSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.markBooking(id(req), req.body.status))));
router.post('/bookings/:id/settle', authorize('channelling.book'), params, validate(settleBookingSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.settleBooking(id(req), req.body.paymentMethod, req.user!.id))));
router.post('/bookings/:id/cancel', authorize('channelling.book'), params, validate(cancelBookingSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.cancelBooking(id(req), req.body, req.user!.id))));
router.post('/bookings/:id/refund', authorize('channelling.book'), params, validate(refundBookingSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.refundBooking(id(req), req.body, req.user!.id))));
router.post('/bookings/:id/transfer', authorize('channelling.book'), params, validate(transferBookingSchema), asyncHandler(async (req, res) => sendSuccess(res, await service.transferBooking(id(req), req.body, req.user!.id))));

// Reports
router.get('/reports/daily-summary', authorize('channelling.view'), validate(dailySummaryQuerySchema, 'query'), asyncHandler(async (req, res) => {
  const q = req.query as { date?: string; doctorId?: number };
  sendSuccess(res, await service.dailySummary(q.date, q.doctorId));
}));

// Doctor professional fees
router.get('/doctor-fees', authorize('doctor_payments.view'), validate(feeQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await payments.listEntries(req.query as unknown as FeeQuery))));
router.get('/doctor-fees/report', authorize('doctor_payments.view'), validate(feeReportQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await payments.report(req.query as unknown as FeeReportQuery))));
router.post('/doctor-fees', authorize('doctor_payments.pay'), validate(feeEntrySchema), asyncHandler(async (req, res) => sendCreated(res, await payments.createEntry(req.body, req.user!.id))));
router.post('/doctor-fees/:id/cancel', authorize('doctor_payments.pay'), params, validate(cancelReasonSchema), asyncHandler(async (req, res) => sendSuccess(res, await payments.cancelEntry(id(req), req.body.reason, req.user!.id))));
router.get('/payouts', authorize('doctor_payments.view'), validate(payoutQuerySchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await payments.listPayouts(req.query as unknown as PayoutQuery))));
router.get('/payouts/:id', authorize('doctor_payments.view'), params, asyncHandler(async (req, res) => sendSuccess(res, await payments.getPayout(id(req)))));
router.post('/payouts', authorize('doctor_payments.pay'), validate(payoutSchema), asyncHandler(async (req, res) => sendCreated(res, await payments.createPayout(req.body, req.user!.id))));
router.post('/payouts/:id/cancel', authorize('doctor_payments.pay'), params, validate(cancelReasonSchema), asyncHandler(async (req, res) => sendSuccess(res, await payments.cancelPayout(id(req), req.body.reason, req.user!.id))));

export default router;
