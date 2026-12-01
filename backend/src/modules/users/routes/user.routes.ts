import { Router } from 'express';
import { authenticate } from '../../../middleware/authenticate.js';
import { authorize } from '../../../middleware/authorize.js';
import { validate } from '../../../middleware/validate.js';
import { asyncHandler } from '../../../shared/utils/asyncHandler.js';
import { userController } from '../controllers/user.controller.js';
import { userService } from '../services/user.service.js';
import {
  createUserSchema,
  updateUserSchema,
  userIdParamSchema,
} from '../validators/user.validators.js';

const router = Router();

router.use(authenticate);

router.get('/', authorize('users.view'), asyncHandler(userController.list));
// The ID a new user will get if the box is left as suggested.
router.get('/next-employee-id', authorize('users.create'), asyncHandler(async (_req, res) => { res.json({ success: true, data: { employeeId: await userService.nextEmployeeId() } }); }));
// Free username for a name, for the Create User form to show before saving.
router.get('/username-suggestion', authorize('users.create'), asyncHandler(async (req, res) => { const name = typeof req.query.name === 'string' ? req.query.name.slice(0, 160) : ''; res.json({ success: true, data: { username: name.trim() ? await userService.usernameFromName(name) : '' } }); }));
router.get(
  '/:id',
  authorize('users.view'),
  validate(userIdParamSchema, 'params'),
  asyncHandler(userController.getById),
);
router.post(
  '/',
  authorize('users.create'),
  validate(createUserSchema),
  asyncHandler(userController.create),
);
router.put(
  '/:id',
  authorize('users.update'),
  validate(userIdParamSchema, 'params'),
  validate(updateUserSchema),
  asyncHandler(userController.update),
);
router.delete(
  '/:id',
  authorize('users.delete'),
  validate(userIdParamSchema, 'params'),
  asyncHandler(userController.remove),
);

export default router;
