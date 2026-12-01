import { Router } from 'express';
import { authenticate } from '../../../middleware/authenticate.js';
import { authorize } from '../../../middleware/authorize.js';
import { validate } from '../../../middleware/validate.js';
import { asyncHandler } from '../../../shared/utils/asyncHandler.js';
import { authController } from '../controllers/auth.controller.js';
import {
  changePasswordSchema,
  loginSchema,
  loginSecondStepSchema,
  twoFactorCodeSchema,
  twoFactorDisableSchema,
  twoFactorEnableSchema,
  userIdParamSchema,
} from '../validators/auth.validators.js';

const router = Router();

router.post('/login', validate(loginSchema), asyncHandler(authController.login));
router.post('/login/two-step', validate(loginSecondStepSchema), asyncHandler(authController.loginSecondStep));
router.post('/logout', asyncHandler(authController.logout));
router.get('/me', authenticate, asyncHandler(authController.me));
router.post('/change-password', authenticate, validate(changePasswordSchema), asyncHandler(authController.changePassword));

// Two-step sign-in with an authenticator app: each user manages their own; administrators can reset it.
router.get('/two-step', authenticate, asyncHandler(authController.twoFactorStatus));
router.post('/two-step/setup', authenticate, asyncHandler(authController.twoFactorSetup));
router.post('/two-step/enable', authenticate, validate(twoFactorEnableSchema), asyncHandler(authController.twoFactorEnable));
router.post('/two-step/disable', authenticate, validate(twoFactorDisableSchema), asyncHandler(authController.twoFactorDisable));
router.post('/two-step/recovery-codes', authenticate, validate(twoFactorCodeSchema), asyncHandler(authController.twoFactorRecoveryCodes));
router.post('/two-step/reset/:userId', authenticate, authorize('users.update'), validate(userIdParamSchema, 'params'), asyncHandler(authController.twoFactorAdminReset));

export default router;
