import { clearSessionCookie, setSessionCookie } from '../../../shared/utils/session-cookie.js';
import type { Request, Response } from 'express';
import { sendSuccess } from '../../../shared/utils/response.js';
import { UnauthorizedError } from '../../../shared/errors/AppError.js';
import { authService } from '../services/auth.service.js';
import type { LoginInput } from '../validators/auth.validators.js';

export const authController = {
  async login(req: Request, res: Response) {
    const { sessionSeconds, ...result } = await authService.login(req.body as LoginInput);
    // Secure cookies are only sent over HTTPS; a hospital LAN install runs on plain http://<computer>:<port>.
    const secure = process.env.NODE_ENV === 'production' && (process.env.APP_URL ?? '').startsWith('https:');
    res.setHeader('Set-Cookie', setSessionCookie(req, result.token, sessionSeconds, secure));
    return sendSuccess(res, result, 'Login successful');
  },

  async logout(req: Request, res: Response) {
    res.setHeader('Set-Cookie', clearSessionCookie(req));
    return res.json({ success: true, message: 'Logged out' });
  },

  async me(req: Request, res: Response) {
    if (!req.user) {
      throw new UnauthorizedError();
    }

    const user = await authService.me(req.user.id);
    return sendSuccess(res, user, 'Profile loaded');
  },
  async changePassword(req: Request, res: Response) {
    if (!req.user) throw new UnauthorizedError();
    await authService.changePassword(req.user.id, req.body);
    res.setHeader('Set-Cookie', clearSessionCookie(req));
    return sendSuccess(res, null, 'Password changed; sign in again');
  },
};
