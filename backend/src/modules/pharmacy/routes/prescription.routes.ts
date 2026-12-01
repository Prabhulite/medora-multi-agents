import { Router } from 'express';
import { authenticate } from '../../../middleware/authenticate.js';
import { authorize, authorizeAny } from '../../../middleware/authorize.js';
import { validate } from '../../../middleware/validate.js';
import { asyncHandler } from '../../../shared/utils/asyncHandler.js';
import { prescriptionController } from '../controllers/prescription.controller.js';
import { createPrescriptionSchema, patientIdParamSchema } from '../validators/prescription.validators.js';
import { prescriptionService } from '../services/prescription.service.js';
import { z } from 'zod';

const router = Router();
router.use(authenticate);
router.get('/medications', authorizeAny('pharmacy.view', 'pharmacy.create', 'pharmacy.inventory.view'), asyncHandler(prescriptionController.listMedications));
router.get('/prescriptions/pending-dispense', authorize('pharmacy.inventory.view'), asyncHandler(prescriptionController.pendingDispense));
router.get('/prescriptions/not-in-catalog', authorizeAny('pharmacy.inventory.view', 'pharmacy.create'), asyncHandler(prescriptionController.notInCatalog));
// Sold from the shelf while the system showed no stock; pharmacy corrects the stock and marks each one done.
router.get('/unstocked-sales', authorize('pharmacy.inventory.view'), asyncHandler(async (req, res) => { res.json({ success: true, data: await prescriptionService.unstockedSales(req.query.all === '1') }); }));
router.post('/unstocked-sales/:id/resolve', authorize('pharmacy.inventory.adjust'), validate(z.object({ id: z.coerce.number().int().positive() }), 'params'), validate(z.object({ note: z.string().trim().max(500).nullable().optional() })), asyncHandler(async (req, res) => { res.json({ success: true, data: await prescriptionService.resolveUnstockedSale(Number(req.params.id), req.body.note ?? null, req.user?.id ?? null) }); }));
router.get('/patients/:patientId/prescriptions', authorizeAny('pharmacy.view', 'pharmacy.inventory.update', 'pharmacy.create'), validate(patientIdParamSchema, 'params'), asyncHandler(prescriptionController.listByPatient));
router.post('/prescriptions', authorize('pharmacy.create'), validate(createPrescriptionSchema), asyncHandler(prescriptionController.create));
export default router;
