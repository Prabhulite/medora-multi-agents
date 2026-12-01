import { createHash, createPublicKey, verify } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LICENSE_ENFORCED } from './enforce.js';
import { RELEASE_PUBLIC_KEY } from './public-key.js';

/**
 * Medora licences: a small text file signed in the vendor's office with the vendor's private key, naming the hospital
 * and the one computer (machine code) allowed to run this copy. The server checks it with the public key built into
 * the release. Copying the program folder to another computer, or editing the file, makes it invalid.
 *
 * Format: base64url(JSON payload) "." base64url(Ed25519 signature of the payload text).
 */
export interface LicensePayload {
  v: 1;
  product: 'medora';
  licenseId: string;
  hospital: string;
  machine: string;
  issuedAt: string;
  /** null: no end date. */
  expiresAt: string | null;
}

export type LicenseState = 'valid' | 'expiring' | 'grace' | 'expired' | 'missing' | 'invalid' | 'not-enforced';

export interface LicenseStatus {
  state: LicenseState;
  /** Can staff use Medora normally (read and write)? */
  canWrite: boolean;
  /** Can staff sign in and look at records? (false only when the licence is missing or not for this computer) */
  canRead: boolean;
  hospital: string | null;
  expiresAt: string | null;
  daysLeft: number | null;
  machineCode: string;
  message: string | null;
}

/** Days after the end date during which Medora keeps working normally, with a warning. Then it becomes read-only. */
export const GRACE_DAYS = 15;
/** Warn this many days before the end date. */
export const WARN_DAYS = 30;
const DAY = 86_400_000;

function readMachineGuid(): string {
  if (process.platform === 'win32') {
    try {
      const out = execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      const match = /MachineGuid\s+REG_SZ\s+([0-9a-fA-F-]{36})/.exec(out);
      if (match) return match[1].toLowerCase();
    } catch { /* fall through */ }
  }
  for (const file of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
    try { const id = readFileSync(file, 'utf8').trim(); if (id) return id.toLowerCase(); } catch { /* next */ }
  }
  return `host:${os.hostname().toLowerCase()}`;
}

/** The computer's code, e.g. 7F3A-91C2-0B5D-E4A8-36F1. Changes only when Windows is reinstalled. */
export function machineCodeFor(rawId: string): string {
  const hex = createHash('sha256').update(`medora-machine:${rawId}`).digest('hex').slice(0, 20).toUpperCase();
  return hex.match(/.{4}/g)!.join('-');
}

let cachedMachineCode: string | null = null;
export function machineCode(): string {
  cachedMachineCode ??= machineCodeFor(readMachineGuid());
  return cachedMachineCode;
}

export function normaliseMachineCode(code: string): string {
  return code.toUpperCase().replace(/[^0-9A-F]/g, '').match(/.{1,4}/g)?.join('-') ?? '';
}

/** Checks the signature and the computer; returns the payload or a reason. Does not look at dates. */
export function decodeLicense(text: string, publicKeyPem: string, forMachine: string): { payload: LicensePayload } | { error: string } {
  const trimmed = text.trim();
  const dot = trimmed.indexOf('.');
  if (dot < 1) return { error: 'The licence file is damaged.' };
  const body = trimmed.slice(0, dot);
  const signature = trimmed.slice(dot + 1);
  let ok = false;
  try { ok = verify(null, Buffer.from(body, 'utf8'), createPublicKey(publicKeyPem), Buffer.from(signature, 'base64url')); } catch { ok = false; }
  if (!ok) return { error: 'The licence file is not genuine or has been changed.' };
  let payload: LicensePayload;
  try { payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as LicensePayload; } catch { return { error: 'The licence file is damaged.' }; }
  if (payload.v !== 1 || payload.product !== 'medora') return { error: 'This licence is not for Medora.' };
  if (normaliseMachineCode(payload.machine) !== normaliseMachineCode(forMachine)) return { error: 'This licence is for a different computer.' };
  return { payload };
}

/** What the licence allows at the given moment. */
export function licenseStatus(text: string | null, publicKeyPem: string, forMachine: string, now: number, enforced = true): LicenseStatus {
  const base = { hospital: null, expiresAt: null, daysLeft: null, machineCode: forMachine };
  if (!enforced) return { ...base, state: 'not-enforced', canWrite: true, canRead: true, message: null };
  if (text === null || !text.trim()) {
    return { ...base, state: 'missing', canWrite: false, canRead: false, message: `Medora is not activated on this computer. Send this machine code to your Medora provider: ${forMachine}` };
  }
  const decoded = decodeLicense(text, publicKeyPem, forMachine);
  if ('error' in decoded) {
    return { ...base, state: 'invalid', canWrite: false, canRead: false, message: `${decoded.error} Send this machine code to your Medora provider: ${forMachine}` };
  }
  const { payload } = decoded;
  const info = { ...base, hospital: payload.hospital, expiresAt: payload.expiresAt };
  if (!payload.expiresAt) return { ...info, state: 'valid', canWrite: true, canRead: true, message: null };
  // The licence runs to the end of its last day.
  const end = Date.parse(`${payload.expiresAt.slice(0, 10)}T23:59:59.999`);
  if (!Number.isFinite(end)) return { ...info, state: 'invalid', canWrite: false, canRead: false, message: 'The licence end date is damaged.' };
  const daysLeft = Math.ceil((end - now) / DAY);
  if (daysLeft > WARN_DAYS) return { ...info, daysLeft, state: 'valid', canWrite: true, canRead: true, message: null };
  if (daysLeft >= 0) return { ...info, daysLeft, state: 'expiring', canWrite: true, canRead: true, message: `The Medora licence ends on ${payload.expiresAt.slice(0, 10)} (${daysLeft} day${daysLeft === 1 ? '' : 's'} left). Contact your Medora provider to renew.` };
  if (-daysLeft <= GRACE_DAYS) return { ...info, daysLeft, state: 'grace', canWrite: true, canRead: true, message: `The Medora licence ended on ${payload.expiresAt.slice(0, 10)}. Medora becomes read-only in ${GRACE_DAYS + daysLeft} day(s). Contact your Medora provider to renew.` };
  return { ...info, daysLeft, state: 'expired', canWrite: false, canRead: true, message: `The Medora licence ended on ${payload.expiresAt.slice(0, 10)}. Records can be viewed and printed, but nothing new can be saved until the licence is renewed.` };
}

/* ---- The running server's licence (file next to the settings, re-read every minute so a new licence works without a restart) ---- */

function licenseFile(): string { return path.resolve(process.env.MEDORA_LICENSE_FILE || 'license.key'); }
function stateFile(): string { return `${licenseFile()}.seen`; }

/** Latest time this server has seen, so turning the PC clock back does not extend a licence. */
function trustedNow(): number {
  const now = Date.now();
  let seen = 0;
  try { seen = Number(readFileSync(stateFile(), 'utf8')) || 0; } catch { /* first run */ }
  if (now > seen) { try { writeFileSync(stateFile(), String(now)); } catch { /* read-only folder: use the clock */ } }
  return Math.max(now, seen);
}

let cache: { at: number; status: LicenseStatus } | null = null;

export function currentLicense(): LicenseStatus {
  if (cache && Date.now() - cache.at < 60_000) return cache.status;
  let text: string | null = null;
  if (LICENSE_ENFORCED) { try { text = readFileSync(licenseFile(), 'utf8'); } catch { text = null; } }
  const status = licenseStatus(text, RELEASE_PUBLIC_KEY, LICENSE_ENFORCED ? machineCode() : '', LICENSE_ENFORCED ? trustedNow() : Date.now(), LICENSE_ENFORCED);
  cache = { at: Date.now(), status };
  return status;
}
