/**
 * Helper the hospital-computer scripts call (deploy/client/*.ps1):
 *   node dist/licensing/cli.js machine-code
 *   node dist/licensing/cli.js check-license <license.key>
 *   node dist/licensing/cli.js verify-release <release.json> <package.zip>
 * Exit code 0 = fine, 1 = refused (reason printed).
 */
import { createHash, createPublicKey, verify } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { licenseStatus, machineCode } from './license.js';
import { RELEASE_PUBLIC_KEY } from './public-key.js';

export interface ReleaseManifest {
  product: 'medora';
  version: string;
  /** Increases with every release; an update is only installed when it is higher than the installed one. */
  build: number;
  file: string;
  sha256: string;
  bytes: number;
  createdAt: string;
  notes?: string;
}

/** The signed part of release.json: every field except the signature, in a fixed order. */
export function manifestText(m: ReleaseManifest): string {
  return JSON.stringify({ product: m.product, version: m.version, build: m.build, file: m.file, sha256: m.sha256, bytes: m.bytes, createdAt: m.createdAt, notes: m.notes ?? '' });
}

export function verifyManifest(m: ReleaseManifest & { signature?: string }, publicKeyPem = RELEASE_PUBLIC_KEY): boolean {
  if (m.product !== 'medora' || !m.signature || !/^[0-9a-f]{64}$/.test(m.sha256) || !Number.isSafeInteger(m.build)) return false;
  try { return verify(null, Buffer.from(manifestText(m), 'utf8'), createPublicKey(publicKeyPem), Buffer.from(m.signature, 'base64url')); } catch { return false; }
}

function sha256File(file: string): Promise<{ sha256: string; bytes: number }> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256'); let bytes = 0;
    createReadStream(file).on('data', (c) => { hash.update(c); bytes += (c as Buffer).length; }).on('error', reject).on('end', () => resolve({ sha256: hash.digest('hex'), bytes }));
  });
}

async function main(argv: string[]) {
  const [command, a, b] = argv;
  if (command === 'machine-code') { console.log(machineCode()); return 0; }
  if (command === 'check-license' && a) {
    const s = licenseStatus(readFileSync(a, 'utf8'), RELEASE_PUBLIC_KEY, machineCode(), Date.now());
    console.log(JSON.stringify({ state: s.state, hospital: s.hospital, expiresAt: s.expiresAt, message: s.message }));
    return s.canRead ? 0 : 1;
  }
  if (command === 'verify-release' && a && b) {
    const m = JSON.parse(readFileSync(a, 'utf8')) as ReleaseManifest & { signature?: string };
    if (!verifyManifest(m)) { console.error('REFUSED: the update is not signed by your Medora provider.'); return 1; }
    const digest = await sha256File(b);
    if (digest.sha256 !== m.sha256 || digest.bytes !== m.bytes) { console.error('REFUSED: the update file is damaged or has been changed.'); return 1; }
    console.log(JSON.stringify({ ok: true, version: m.version, build: m.build }));
    return 0;
  }
  console.error('Usage: cli.js machine-code | check-license <file> | verify-release <release.json> <package.zip>');
  return 2;
}

if (process.argv[1] && /cli\.(js|ts)$/.test(process.argv[1])) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
}
