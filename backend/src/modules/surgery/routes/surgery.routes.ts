import { Router } from 'express';
import { authenticate } from '../../../middleware/authenticate.js';
import { authorize } from '../../../middleware/authorize.js';
import { validate } from '../../../middleware/validate.js';
import { asyncHandler } from '../../../shared/utils/asyncHandler.js';
import { surgeryController } from '../controllers/surgery.controller.js';
import { surgeryService } from '../services/surgery.service.js';
import { createRoomSchema, roomListSchema, scheduleSurgerySchema, updateRoomSchema, surgeryActionSchema, surgeryCaseIdSchema, surgeryListSchema, surgeryNotesSchema } from '../validators/surgery.validators.js';

const router = Router(); router.use(authenticate);
router.get('/rooms', authorize('surgery.view'), validate(roomListSchema, 'query'), asyncHandler(surgeryController.rooms));
router.post('/rooms', authorize('surgery.update'), validate(createRoomSchema), asyncHandler(surgeryController.createRoom));
router.patch('/rooms/:id', authorize('surgery.update'), validate(surgeryCaseIdSchema, 'params'), validate(updateRoomSchema), asyncHandler(surgeryController.updateRoom));
router.get('/cases', authorize('surgery.view'), validate(surgeryListSchema, 'query'), asyncHandler(surgeryController.cases));
router.post('/cases', authorize('surgery.create'), validate(scheduleSurgerySchema), asyncHandler(surgeryController.schedule));
router.patch('/cases/:id/notes', authorize('surgery.update'), validate(surgeryCaseIdSchema, 'params'), validate(surgeryNotesSchema), asyncHandler(async (req, res) => { res.json({ success: true, data: await surgeryService.updateNotes(Number(req.params.id), req.body, req.user?.id ?? null) }); }));
router.patch('/cases/:id/action', authorize('surgery.update'), validate(surgeryCaseIdSchema, 'params'), validate(surgeryActionSchema), asyncHandler(surgeryController.action));
export default router;
