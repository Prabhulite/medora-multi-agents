import { z } from 'zod';

export const loginSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, 'Username must be at least 3 characters')
    .max(80, 'Username must be at most 80 characters'),
  password: z
    .string()
    .min(1, 'Password is required')
    .max(128, 'Password must be at most 128 characters'),
  // Keep this computer signed in for REMEMBER_ME_DAYS instead of one working day.
  rememberMe: z.boolean().optional().default(false),
});

// Input type: rememberMe may be left out (it defaults to false).
export type LoginInput = z.input<typeof loginSchema>;
/** A 6-digit authenticator code, or a recovery code like 7KQ4-M2XP. */
const twoStepCode = z.string().trim().min(6, 'Enter the 6-digit code').max(20);
export const loginSecondStepSchema = z.object({ challenge: z.string().min(20).max(2000), code: twoStepCode });
export type LoginSecondStepInput = z.infer<typeof loginSecondStepSchema>;
export const twoFactorEnableSchema = z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code from the app') });
export const twoFactorCodeSchema = z.object({ code: twoStepCode });
export const twoFactorDisableSchema = z.object({ password: z.string().min(1).max(128), code: twoStepCode });
export const userIdParamSchema = z.object({ userId: z.coerce.number().int().positive() });

export const changePasswordSchema = z.object({ currentPassword: z.string().min(1).max(128), newPassword: z.string().min(12).max(128) }).refine((value) => value.currentPassword !== value.newPassword, { path: ['newPassword'], message: 'New password must be different' });
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
