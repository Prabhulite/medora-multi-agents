import { Router } from 'express';
import { authenticate } from '../../../middleware/authenticate.js';
import { authorize, authorizeAny } from '../../../middleware/authorize.js';
import { validate } from '../../../middleware/validate.js';
import { asyncHandler } from '../../../shared/utils/asyncHandler.js';
import { surgeryController } from '../controllers/surgery.controller.js';
import { surgeryService } from '../services/surgery.service.js';
import { procedureCreateSchema, procedureListSchema, procedureUpdateSchema, surgeryProcedureService } from '../services/surgery-procedure.service.js';
import { createRoomSchema, roomListSchema, scheduleSurgerySchema, updateRoomSchema, surgeryActionSchema, surgeryCaseIdSchema, surgeryListSchema, surgeryNotesSchema } from '../validators/surgery.validators.js';

const router = Router(); router.use(authenticate);
router.get('/rooms', authorize('surgery.view'), validate(roomListSchema, 'query'), asyncHandler(surgeryController.rooms));
router.post('/rooms', authorize('surgery.update'), validate(createRoomSchema), asyncHandler(surgeryController.createRoom));
router.patch('/rooms/:id', authorize('surgery.update'), validate(surgeryCaseIdSchema, 'params'), validate(updateRoomSchema), asyncHandler(surgeryController.updateRoom));
router.get('/cases', authorize('surgery.view'), validate(surgeryListSchema, 'query'), asyncHandler(surgeryController.cases));
router.post('/cases', authorize('surgery.create'), validate(scheduleSurgerySchema), asyncHandler(surgeryController.schedule));
router.patch('/cases/:id/notes', authorize('surgery.update'), validate(surgeryCaseIdSchema, 'params'), validate(surgeryNotesSchema), asyncHandler(async (req, res) => { res.json({ success: true, data: await surgeryService.updateNotes(Number(req.params.id), req.body, req.user?.id ?? null) }); }));
router.patch('/cases/:id/action', authorize('surgery.update'), validate(surgeryCaseIdSchema, 'params'), validate(surgeryActionSchema), asyncHandler(surgeryController.action));
// Operation price list (Price List → Surgeries): read by OT, billing and price-list staff; changed by OT managers or service managers.
router.get('/procedures', authorizeAny('surgery.view', 'billing.view', 'services.view'), validate(procedureListSchema, 'query'), asyncHandler(async (req, res) => { res.json({ success: true, data: await surgeryProcedureService.list(req.query.includeInactive === 'true') }); }));
router.post('/procedures', authorizeAny('surgery.update', 'services.update', 'services.create'), validate(procedureCreateSchema), asyncHandler(async (req, res) => { res.status(201).json({ success: true, data: await surgeryProcedureService.create(req.body) }); }));
router.patch('/procedures/:id', authorizeAny('surgery.update', 'services.update'), validate(surgeryCaseIdSchema, 'params'), validate(procedureUpdateSchema), asyncHandler(async (req, res) => { res.json({ success: true, data: await surgeryProcedureService.update(Number(req.params.id), req.body) }); }));
export default router;
