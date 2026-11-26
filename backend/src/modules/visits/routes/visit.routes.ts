import { Router } from 'express';
import { authenticate } from '../../../middleware/authenticate.js';
import { authorize } from '../../../middleware/authorize.js';
import { validate } from '../../../middleware/validate.js';
import { asyncHandler } from '../../../shared/utils/asyncHandler.js';
import { visitController } from '../controllers/visit.controller.js';
import {
  createOpCheckinWithVitalsSchema,
  doctorQueueSchema,
  visitIdSchema,
  visitListSchema,
  vitalsSchema,
} from '../validators/visit.validators.js';
import { authorizeAny } from '../../../middleware/authorize.js';
import { z } from 'zod';
import { queueStream } from '../queue-events.js';
import { orderedTestsForVisit } from '../services/ordered-tests.js';

const router = Router();
router.use(authenticate);

router.get(
  '/',
  authorize('visits.view'),
  validate(visitListSchema, 'query'),
  asyncHandler(visitController.list),
);

router.get(
  '/patients/:patientId/appointments',
  authorize('visits.checkin'),
  validate(z.object({ patientId: z.coerce.number().int().positive() }), 'params'),
  asyncHandler(visitController.patientAppointments),
);

router.post(
  '/checkin',
  authorize('visits.checkin'),
  validate(createOpCheckinWithVitalsSchema),
  asyncHandler(visitController.checkin),
);

// Live updates for the doctor queue (Server-Sent Events); the screen re-fetches /doctor-queue on each event.
router.get('/:id/ordered-tests', authorizeAny('billing.create', 'visits.view', 'visits.checkin'), validate(z.object({ id: z.coerce.number().int().positive() }), 'params'), asyncHandler(async (req, res) => { res.json({ success: true, data: await orderedTestsForVisit(Number(req.params.id)) }); }));
router.get('/queue-stream', authorizeAny('visits.consult', 'visits.view'), queueStream);

router.get(
  '/doctor-queue',
  authorizeAny('visits.consult', 'visits.view'),
  validate(doctorQueueSchema, 'query'),
  asyncHandler(visitController.doctorQueue),
);

router.get(
  '/:id',
  authorizeAny('visits.view', 'visits.consult', 'visits.checkin'),
  validate(visitIdSchema, 'params'),
  asyncHandler(visitController.get),
);

router.patch(
  '/:id/vitals',
  authorizeAny('visits.checkin', 'visits.consult'),
  validate(visitIdSchema, 'params'),
  validate(vitalsSchema),
  asyncHandler(visitController.updateVitals),
);

router.post(
  '/:id/complete-consultation',
  authorize('visits.consult'),
  validate(visitIdSchema, 'params'),
  asyncHandler(visitController.completeConsultation),
);

router.post(
  '/:id/start-consultation',
  authorize('visits.consult'),
  validate(visitIdSchema, 'params'),
  asyncHandler(visitController.startConsultation),
);

router.patch(
  '/:id/checkout',
  authorize('visits.checkout'),
  validate(visitIdSchema, 'params'),
  asyncHandler(visitController.checkout),
);

export default router;
