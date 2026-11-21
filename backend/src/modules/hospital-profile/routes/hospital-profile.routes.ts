import { Router } from 'express';
import { authenticate } from '../../../middleware/authenticate.js';
import { authorize } from '../../../middleware/authorize.js';
import { validate } from '../../../middleware/validate.js';
import { asyncHandler } from '../../../shared/utils/asyncHandler.js';
import { hospitalProfileController } from '../controllers/hospital-profile.controller.js';
import { upsertHospitalProfileSchema } from '../validators/hospital-profile.validators.js';

import { sendSuccess } from '../../../shared/utils/response.js';
import { hospitalLetterhead } from '../services/letterhead.service.js';

const router = Router();

/** Name and logo only, for the login screen. */
export const publicHospitalRouter = Router();
publicHospitalRouter.get('/', asyncHandler(async (_req, res) => {
  const { hospitalName, logoData } = await hospitalLetterhead();
  sendSuccess(res, { hospitalName, logoData });
}));

router.use(authenticate);

// Letterhead for printouts and screen headers: every signed-in user prints something.
router.get('/letterhead', asyncHandler(async (_req, res) => sendSuccess(res, await hospitalLetterhead())));

router.get('/', authorize('hospital_profile.view'), asyncHandler(hospitalProfileController.get));

router.put(
  '/',
  authorize('hospital_profile.update'),
  validate(upsertHospitalProfileSchema),
  asyncHandler(hospitalProfileController.upsert),
);

export default router;
