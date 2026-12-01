import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(5163),
  APP_URL: z.string().url().default('http://localhost:5163'),
  FRONTEND_URL: z.string().url().default('http://localhost:5164'),
  DB_HOST: z.string().min(1),
  DB_PORT: z.coerce.number().default(3306),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string().optional().default(''),
  DB_NAME: z.string().min(1),
  JWT_SECRET: z.string().min(16),
  JWT_EXPIRES_IN: z.string().default('8h'),
  /** "Remember me on this computer": how many days the sign-in lasts. */
  REMEMBER_ME_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  /**
   * Key that encrypts authenticator-app secrets in the database. Optional: when unset it is derived from JWT_SECRET,
   * in which case changing JWT_SECRET means every user must set up two-step sign-in again.
   */
  TOTP_ENCRYPTION_KEY: z.string().min(32).optional(),
  /**
   * Ward barcode scanning: when true, recording a medicine as given needs both scans (wristband + medicine) or a
   * written reason for skipping them. When false (default), scans are checked when made and recorded as verified.
   */
  MEDICATION_SCAN_REQUIRED: z.enum(['true', 'false']).optional().default('false').transform((v) => v === 'true'),
  SUPER_ADMIN_USERNAME: z.string().min(3),
  SUPER_ADMIN_PASSWORD: z.string().min(8),
  SUPER_ADMIN_FULL_NAME: z.string().min(2),
  SUPER_ADMIN_EMAIL: z.string().email(),
  /**
   * Installed on a hospital computer and used over the hospital's own network (LAN), not the internet: plain
   * http://<computer>:<port> addresses are allowed in production.
   */
  LAN_MODE: z.enum(['true', 'false']).optional().default('false').transform((v) => v === 'true'),
  /** Built portals the server hands out itself (installed copies). Admin portal on PORT, doctor portal on DOCTOR_PORT. */
  ADMIN_SITE_DIR: z.string().optional(),
  DOCTOR_SITE_DIR: z.string().optional(),
  DOCTOR_PORT: z.coerce.number().int().min(1).max(65535).optional(),
}).superRefine((value, ctx) => {
  if (value.NODE_ENV !== 'production') return;
  for (const field of ['APP_URL', 'FRONTEND_URL'] as const) {
    const url = new URL(value[field]);
    if (value.LAN_MODE) continue;
    if (url.protocol !== 'https:' || url.hostname === 'localhost' || url.hostname.endsWith('.example') || url.hostname.endsWith('.example.com')) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [field], message: 'Production requires a public HTTPS URL' });
    }
  }
  if (!value.DB_PASSWORD || value.DB_PASSWORD === 'change-this-database-password') ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['DB_PASSWORD'], message: 'Set a production database password' });
  if (value.JWT_SECRET.length < 32 || value.JWT_SECRET === 'replace-with-a-long-random-production-secret' || value.JWT_SECRET === 'change-me-to-a-long-random-secret') ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['JWT_SECRET'], message: 'Set a unique production signing secret of at least 32 characters' });
  if (value.SUPER_ADMIN_PASSWORD.length < 12 || value.SUPER_ADMIN_PASSWORD === 'change-this-admin-password') ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['SUPER_ADMIN_PASSWORD'], message: 'Set a unique production admin password of at least 12 characters' });
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
