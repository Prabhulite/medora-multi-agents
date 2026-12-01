// Shared by the office tools. The private key never leaves the office computer and is never committed.
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const keyDir = process.env.MEDORA_SIGNING_DIR || path.join(os.homedir(), '.medora-signing');
export const privateKeyFile = path.join(keyDir, 'medora-signing-key.pem');
const publicKeyModule = path.join(repoRoot, 'backend', 'src', 'licensing', 'public-key.ts');

export function loadPrivateKey() {
  if (!existsSync(privateKeyFile)) throw new Error(`No signing key at ${privateKeyFile}. Run: node deploy/office/medora-keys.mjs`);
  return createPrivateKey(readFileSync(privateKeyFile, 'utf8'));
}

export function publicKeyPem(privateKey = loadPrivateKey()) {
  return createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString();
}

export function signText(text, privateKey = loadPrivateKey()) {
  return sign(null, Buffer.from(text, 'utf8'), privateKey).toString('base64url');
}

export function writePublicKeyModule(pem) {
  const body = `/**\n * Public half of the Medora signing key (the private half stays in the vendor's office: ~/.medora-signing).\n * Licences and update packages are accepted only when signed with the matching private key.\n * Written by deploy/office/medora-keys.mjs; do not edit by hand.\n */\nexport const RELEASE_PUBLIC_KEY = ${JSON.stringify(pem)};\n`;
  writeFileSync(publicKeyModule, body);
}

export function createKeys() {
  if (existsSync(privateKeyFile)) throw new Error(`A signing key already exists at ${privateKeyFile}. Replacing it would invalidate every licence already issued.`);
  mkdirSync(keyDir, { recursive: true });
  const { privateKey } = generateKeyPairSync('ed25519');
  writeFileSync(privateKeyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
  writePublicKeyModule(publicKeyPem(privateKey));
  return privateKeyFile;
}
