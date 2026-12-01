import { clearSessionCookie, setSessionCookie } from '../../../shared/utils/session-cookie.js';
import type { Request, Response } from 'express';
import { sendSuccess } from '../../../shared/utils/response.js';
import { UnauthorizedError } from '../../../shared/errors/AppError.js';
import { authService } from '../services/auth.service.js';
import { twoFactorService } from '../services/two-factor.service.js';
import type { LoginInput, LoginSecondStepInput } from '../validators/auth.validators.js';

// Secure cookies are only sent over HTTPS; a hospital LAN install runs on plain http://<computer>:<port>.
const secureCookie = () => process.env.NODE_ENV === 'production' && (process.env.APP_URL ?? '').startsWith('https:');

function startSession(req: Request, res: Response, session: { token: string; sessionSeconds: number }) {
  res.setHeader('Set-Cookie', setSessionCookie(req, session.token, session.sessionSeconds, secureCookie()));
}

function userId(req: Request): number {
  if (!req.user) throw new UnauthorizedError();
  return req.user.id;
}

export const authController = {
  async login(req: Request, res: Response) {
    const result = await authService.login(req.body as LoginInput);
    if (result.twoFactorRequired) {
      return sendSuccess(res, { twoFactorRequired: true, challenge: result.challenge }, 'Enter the code from your authenticator app');
    }
    const { sessionSeconds, ...rest } = result;
    startSession(req, res, { token: rest.token, sessionSeconds });
    return sendSuccess(res, rest, 'Login successful');
  },

  async loginSecondStep(req: Request, res: Response) {
    const { sessionSeconds, ...rest } = await authService.loginSecondStep(req.body as LoginSecondStepInput);
    startSession(req, res, { token: rest.token, sessionSeconds });
    return sendSuccess(res, rest, 'Login successful');
  },

  async logout(req: Request, res: Response) {
    res.setHeader('Set-Cookie', clearSessionCookie(req));
    return res.json({ success: true, message: 'Logged out' });
  },

  async me(req: Request, res: Response) {
    const user = await authService.me(userId(req));
    return sendSuccess(res, user, 'Profile loaded');
  },
  async changePassword(req: Request, res: Response) {
    await authService.changePassword(userId(req), req.body);
    res.setHeader('Set-Cookie', clearSessionCookie(req));
    return sendSuccess(res, null, 'Password changed; sign in again');
  },

  async twoFactorStatus(req: Request, res: Response) {
    return sendSuccess(res, await twoFactorService.status(userId(req)));
  },
  async twoFactorSetup(req: Request, res: Response) {
    return sendSuccess(res, await twoFactorService.beginSetup(userId(req)), 'Scan the code with your authenticator app');
  },
  async twoFactorEnable(req: Request, res: Response) {
    return sendSuccess(res, await twoFactorService.enable(userId(req), req.body.code), 'Two-step sign-in is on');
  },
  async twoFactorDisable(req: Request, res: Response) {
    await twoFactorService.disable(userId(req), req.body.password, req.body.code);
    return sendSuccess(res, null, 'Two-step sign-in is off');
  },
  async twoFactorRecoveryCodes(req: Request, res: Response) {
    return sendSuccess(res, await twoFactorService.regenerateRecoveryCodes(userId(req), req.body.code), 'New recovery codes created');
  },
  async twoFactorAdminReset(req: Request, res: Response) {
    await twoFactorService.adminReset(Number(req.params.userId));
    return sendSuccess(res, null, 'Two-step sign-in reset; the user can sign in with the password and set it up again');
  },
};
