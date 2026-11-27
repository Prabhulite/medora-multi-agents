import type { Request } from 'express';

/**
 * Each portal keeps its own sign-in. Browsers share cookies between ports of one address, so the admin portal
 * (http://server:8080) and the doctor portal (http://server:8081) would otherwise overwrite each other's session when
 * both are open in one browser. The portal says which one it is with the X-Medora-Portal header (or ?portal= for
 * requests that cannot carry headers, such as the live queue stream). The admin cookie keeps its old name, so
 * existing sign-ins carry on after an update.
 */
const ADMIN = 'medora_session';
const DOCTOR = 'medora_doctor_session';

export function portalOf(req: Request): 'admin' | 'doctor' {
  const header = req.get('x-medora-portal');
  const query = typeof req.query?.portal === 'string' ? req.query.portal : undefined;
  return (header ?? query) === 'doctor' ? 'doctor' : 'admin';
}

export function sessionCookieName(req: Request): string {
  return portalOf(req) === 'doctor' ? DOCTOR : ADMIN;
}

export function readSessionCookie(req: Request): string | undefined {
  const name = `${sessionCookieName(req)}=`;
  const part = (req.headers.cookie ?? '').split(';').map((p) => p.trim()).find((p) => p.startsWith(name));
  const value = part?.slice(name.length);
  return value || undefined;
}

export function setSessionCookie(req: Request, token: string, maxAgeSeconds: number, secure: boolean): string {
  return `${sessionCookieName(req)}=${token}; Max-Age=${maxAgeSeconds}; Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

export function clearSessionCookie(req: Request): string {
  return `${sessionCookieName(req)}=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax`;
}
