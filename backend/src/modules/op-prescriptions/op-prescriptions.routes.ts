import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize, authorizeAny } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { sendCreated, sendSuccess } from '../../shared/utils/response.js';
import { opPrescriptionService } from './op-prescriptions.service.js';
import { cancelOpPrescriptionSchema, createOpPrescriptionSchema, listOpPrescriptionSchema, opPrescriptionIdSchema, safetyCheckSchema } from './op-prescriptions.validators.js';
import { AppDataSource } from '../../config/data-source.js';
import { drugSafetyService } from '../clinical/services/drug-safety.service.js';

const router = Router();
router.use(authenticate);
const canRead = authorizeAny('pharmacy.create', 'pharmacy.view', 'patients.view');

router.get('/', canRead, validate(listOpPrescriptionSchema, 'query'), asyncHandler(async (req, res) => sendSuccess(res, await opPrescriptionService.list({
  patientId: req.query.patientId ? Number(req.query.patientId) : undefined,
  visitId: req.query.visitId ? Number(req.query.visitId) : undefined,
}))));
router.get('/order-catalog', authorize('pharmacy.create'), asyncHandler(async (_req, res) => sendSuccess(res, await opPrescriptionService.orderCatalog())));
router.get('/recent', canRead, asyncHandler(async (_req, res) => sendSuccess(res, await opPrescriptionService.recent(25))));
// Live prescribing-safety review (interactions, duplicates, dose limits, age, allergies); nothing is saved.
router.post('/safety-check', authorize('pharmacy.create'), validate(safetyCheckSchema), asyncHandler(async (req, res) => sendSuccess(res, await drugSafetyService.review(AppDataSource.manager, req.body.patientId, req.body.items))));
router.post('/', authorize('pharmacy.create'), validate(createOpPrescriptionSchema), asyncHandler(async (req, res) => sendCreated(res, await opPrescriptionService.create(req.body, req.user?.id ?? null), 'Prescription saved')));
router.get('/:id', canRead, validate(opPrescriptionIdSchema, 'params'), asyncHandler(async (req, res) => sendSuccess(res, await opPrescriptionService.get(Number(req.params.id)))));
router.post('/:id/print', canRead, validate(opPrescriptionIdSchema, 'params'), asyncHandler(async (req, res) => sendSuccess(res, await opPrescriptionService.markPrinted(Number(req.params.id), req.user?.id ?? null))));
router.post('/:id/cancel', authorize('pharmacy.create'), validate(opPrescriptionIdSchema, 'params'), validate(cancelOpPrescriptionSchema), asyncHandler(async (req, res) => sendSuccess(res, await opPrescriptionService.cancel(Number(req.params.id), req.body.reason, req.user?.id ?? null), 'Prescription cancelled')));

export default router;
