import { Router } from 'express';
import { authenticate } from '../../../middleware/authenticate.js';
import { authorize, authorizeAny } from '../../../middleware/authorize.js';
import { validate } from '../../../middleware/validate.js';
import { asyncHandler } from '../../../shared/utils/asyncHandler.js';
import { inpatientController } from '../controllers/inpatient.controller.js';
import { addBedsSchema, createWardSchema, updateBedSchema, updateWardSchema, wardIdParamSchema } from '../validators/inpatient.validators.js';
import { inpatientService } from '../services/inpatient.service.js';
import { wristbandService } from '../services/wristband.service.js';
import { z } from 'zod';
import { admissionIdParamSchema, admissionListQuerySchema, admissionMedicationReviewSchema, carePlanIdParamSchema, closeCarePlanSchema, continueCarePlanSchema, createAdmissionSchema, createCarePlanSchema, createNursingHandoffSchema, dischargeSummaryEditSchema, dischargeSummarySchema, dueCarePlanQuerySchema, escalateNursingHandoffSchema, handoffIdParamSchema, handoffReceiverQuerySchema, medicationAdministrationSchema, nursingHandoffIdParamSchema, nursingObservationSchema, pendingHandoffQuerySchema, reassignNursingHandoffSchema, transferBedSchema } from '../validators/inpatient.validators.js';

const router = Router(); router.use(authenticate);
router.get('/wards', authorize('inpatient.view'), asyncHandler(inpatientController.wards));
router.get('/beds', authorize('inpatient.view'), asyncHandler(inpatientController.beds));
// Ward and bed setup (inpatient.wards.manage).
const W = 'inpatient.wards.manage';
router.get('/wards/setup', authorize(W), asyncHandler(async (_req, res) => { res.json({ success: true, data: await inpatientService.wardsForSetup() }); }));
router.post('/wards', authorize(W), validate(createWardSchema), asyncHandler(async (req, res) => { res.status(201).json({ success: true, data: await inpatientService.createWard(req.body) }); }));
router.patch('/wards/:id', authorize(W), validate(wardIdParamSchema, 'params'), validate(updateWardSchema), asyncHandler(async (req, res) => { res.json({ success: true, data: await inpatientService.updateWard(Number(req.params.id), req.body) }); }));
router.post('/wards/:id/beds', authorize(W), validate(wardIdParamSchema, 'params'), validate(addBedsSchema), asyncHandler(async (req, res) => { res.status(201).json({ success: true, data: await inpatientService.addBeds(Number(req.params.id), req.body.numbers) }); }));
router.patch('/beds/:id', authorize(W), validate(wardIdParamSchema, 'params'), validate(updateBedSchema), asyncHandler(async (req, res) => { res.json({ success: true, data: await inpatientService.updateBed(Number(req.params.id), req.body) }); }));
router.delete('/beds/:id', authorize(W), validate(wardIdParamSchema, 'params'), asyncHandler(async (req, res) => { res.json({ success: true, data: await inpatientService.deleteBed(Number(req.params.id)) }); }));
router.get('/care-plans/due', authorize('inpatient.view'), validate(dueCarePlanQuerySchema, 'query'), asyncHandler(inpatientController.dueCarePlans));
router.get('/handoffs/pending', authorize('inpatient.view'), validate(pendingHandoffQuerySchema, 'query'), asyncHandler(inpatientController.pendingNursingHandoffs));
router.get('/handoffs/receivers', authorize('inpatient.update'), validate(handoffReceiverQuerySchema, 'query'), asyncHandler(inpatientController.handoffReceivers));
router.get('/handoffs/:handoffId/context', authorize('inpatient.view'), validate(handoffIdParamSchema, 'params'), asyncHandler(inpatientController.nursingHandoffContext));
router.get('/admissions', authorize('inpatient.view'), validate(admissionListQuerySchema, 'query'), asyncHandler(inpatientController.admissions));
// Money still owed per admission (running inpatient bill + unpaid bills). Only staff who can see bills.
router.get('/admissions/dues', authorize('inpatient.view'), authorizeAny('inpatient_billing.view', 'billing.view'), asyncHandler(async (req, res) => {
  const ids = String(req.query.ids ?? '').split(',').map((v) => Number(v.trim())).filter((n) => Number.isInteger(n) && n > 0);
  res.json({ success: true, data: await inpatientService.admissionDues(ids) });
}));
router.post('/admissions', authorize('inpatient.create'), validate(createAdmissionSchema), asyncHandler(inpatientController.admit));
router.get('/admissions/:id', authorize('inpatient.view'), validate(admissionIdParamSchema, 'params'), asyncHandler(inpatientController.admission));
router.get('/admissions/:id/handoffs', authorize('inpatient.view'), validate(admissionIdParamSchema, 'params'), asyncHandler(inpatientController.nursingHandoffs));
router.post('/admissions/:id/handoffs', authorize('inpatient.update'), validate(admissionIdParamSchema, 'params'), validate(createNursingHandoffSchema), asyncHandler(inpatientController.createNursingHandoff));
router.post('/admissions/:id/handoffs/:handoffId/acknowledge', authorize('inpatient.update'), validate(nursingHandoffIdParamSchema, 'params'), asyncHandler(inpatientController.acknowledgeNursingHandoff));
router.get('/admissions/:id/handoffs/:handoffId/assignments', authorize('inpatient.view'), validate(nursingHandoffIdParamSchema, 'params'), asyncHandler(inpatientController.nursingHandoffAssignments));
router.post('/admissions/:id/handoffs/:handoffId/reassign', authorize('inpatient.view', 'inpatient.update', 'inpatient.handoff.reassign'), validate(nursingHandoffIdParamSchema, 'params'), validate(reassignNursingHandoffSchema), asyncHandler(inpatientController.reassignNursingHandoff));
router.get('/admissions/:id/handoffs/:handoffId/escalations', authorize('inpatient.view'), validate(nursingHandoffIdParamSchema, 'params'), asyncHandler(inpatientController.nursingHandoffEscalations));
router.post('/admissions/:id/handoffs/:handoffId/escalate', authorize('inpatient.view', 'inpatient.update', 'inpatient.handoff.escalate'), validate(nursingHandoffIdParamSchema, 'params'), validate(escalateNursingHandoffSchema), asyncHandler(inpatientController.escalateNursingHandoff));
router.get('/admissions/:id/care-plans', authorize('inpatient.view'), validate(admissionIdParamSchema, 'params'), asyncHandler(inpatientController.carePlans));
router.post('/admissions/:id/care-plans', authorize('inpatient.update'), validate(admissionIdParamSchema, 'params'), validate(createCarePlanSchema), asyncHandler(inpatientController.addCarePlan));
router.get('/admissions/:id/care-plans/:planId/reviews', authorize('inpatient.view'), validate(carePlanIdParamSchema, 'params'), asyncHandler(inpatientController.carePlanReviews));
router.post('/admissions/:id/care-plans/:planId/reviews', authorize('inpatient.update'), validate(carePlanIdParamSchema, 'params'), validate(continueCarePlanSchema), asyncHandler(inpatientController.continueCarePlan));
router.patch('/admissions/:id/care-plans/:planId/close', authorize('inpatient.update'), validate(carePlanIdParamSchema, 'params'), validate(closeCarePlanSchema), asyncHandler(inpatientController.closeCarePlan));
router.get('/admissions/:id/medication-orders', authorize('inpatient.view'), validate(admissionIdParamSchema, 'params'), asyncHandler(inpatientController.medicationOrders));
router.get('/admissions/:id/discharge-report', authorize('inpatient.view'), validate(admissionIdParamSchema, 'params'), asyncHandler(inpatientController.dischargeReport));
router.get('/admissions/:id/discharge-medication-review', authorize('inpatient.view'), validate(admissionIdParamSchema, 'params'), asyncHandler(inpatientController.dischargeMedicationReview));
router.get('/admissions/:id/admission-medication-review', authorize('inpatient.view', 'clinical.view'), validate(admissionIdParamSchema, 'params'), asyncHandler(inpatientController.admissionMedicationReview));
router.post('/admissions/:id/admission-medication-review', authorize('inpatient.view', 'inpatient.update', 'clinical.view'), validate(admissionIdParamSchema, 'params'), validate(admissionMedicationReviewSchema), asyncHandler(inpatientController.recordAdmissionMedicationReview));
router.get('/admissions/:id/medication-administrations', authorize('inpatient.view'), validate(admissionIdParamSchema, 'params'), asyncHandler(inpatientController.medicationAdministrations));
router.post('/admissions/:id/medication-administrations', authorize('inpatient.update'), validate(admissionIdParamSchema, 'params'), validate(medicationAdministrationSchema), asyncHandler(inpatientController.addMedicationAdministration));
router.get('/admissions/:id/transfers', authorize('inpatient.view'), validate(admissionIdParamSchema, 'params'), asyncHandler(inpatientController.transfers));
router.post('/admissions/:id/transfers', authorize('inpatient.update'), validate(admissionIdParamSchema, 'params'), validate(transferBedSchema), asyncHandler(inpatientController.transfer));
router.get('/admissions/:id/observations', authorize('inpatient.view'), validate(admissionIdParamSchema, 'params'), asyncHandler(inpatientController.observations));
router.post('/admissions/:id/observations', authorize('inpatient.update'), validate(admissionIdParamSchema, 'params'), validate(nursingObservationSchema), asyncHandler(inpatientController.addObservation));
router.patch('/admissions/:id/discharge', authorize('inpatient.view', 'inpatient.update', 'clinical.view', 'clinical.update'), validate(admissionIdParamSchema, 'params'), validate(dischargeSummarySchema), asyncHandler(inpatientController.discharge));
router.patch('/admissions/:id/discharge-summary', authorize('inpatient.view', 'inpatient.update', 'clinical.view', 'clinical.update'), validate(admissionIdParamSchema, 'params'), validate(dischargeSummaryEditSchema), asyncHandler(inpatientController.updateDischargeSummary));
// Barcode medication administration: wristband print data, and what a scanned medicine pack is.
router.get('/admissions/:id/wristband', authorizeAny('inpatient.view', 'inpatient.update'), validate(admissionIdParamSchema, 'params'), asyncHandler(async (req, res) => { res.json({ success: true, data: await wristbandService.wristband(Number(req.params.id)) }); }));
router.get('/scan/medicine', authorizeAny('inpatient.view', 'inpatient.update'), validate(z.object({ code: z.string().trim().min(1).max(80) }), 'query'), asyncHandler(async (req, res) => { res.json({ success: true, data: await wristbandService.medicineByScan(String(req.query.code)) }); }));

export default router;
