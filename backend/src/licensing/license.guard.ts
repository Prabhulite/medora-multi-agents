import type { NextFunction, Request, Response } from 'express';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { currentLicense } from './license.js';

let version: string | null | undefined;
/** The installed release's version (version.json next to the program folder), or null while developing. */
export function releaseVersion(): string | null {
  if (version !== undefined) return version;
  try { version = (JSON.parse(readFileSync(path.resolve(process.env.MEDORA_APP_DIR || '.', 'version.json'), 'utf8')) as { version?: string }).version ?? null; }
  catch { version = null; }
  return version;
}

/** Public: the sign-in page and the app banner show this. */
export function licenseStatusHandler(_req: Request, res: Response) {
  const s = currentLicense();
  res.json({ success: true, data: { state: s.state, canWrite: s.canWrite, canRead: s.canRead, hospital: s.hospital, expiresAt: s.expiresAt, daysLeft: s.daysLeft, machineCode: s.state === 'not-enforced' ? null : s.machineCode, message: s.message, version: releaseVersion() } });
}

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * No licence for this computer: nothing works except the licence status. Licence ended (after the grace period):
 * records can still be read and printed (patient care must not stop), but nothing new is saved. Signing in and out
 * stays possible so staff can read.
 */
export function licenseGuard(req: Request, res: Response, next: NextFunction) {
  const s = currentLicense();
  if (s.canWrite) return next();
  if (!s.canRead) return res.status(403).json({ success: false, code: 'LICENSE_REQUIRED', message: s.message });
  if (READ_METHODS.has(req.method) || /^\/auth\/(login|logout)$/.test(req.path)) return next();
  return res.status(403).json({ success: false, code: 'LICENSE_EXPIRED', message: s.message });
}
