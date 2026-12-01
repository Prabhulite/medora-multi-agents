import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  base32Decode,
  base32Encode,
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  hotp,
  otpauthUri,
  totpCounter,
  verifyTotp,
} from './totp.js';

// RFC 6238 appendix B, SHA-1 key "12345678901234567890"; authenticator apps show the last 6 digits.
const RFC_KEY = Buffer.from('12345678901234567890', 'ascii');
const RFC_VECTORS: Array<[number, string]> = [
  [59, '287082'],
  [1111111109, '081804'],
  [1111111111, '050471'],
  [1234567890, '005924'],
  [2000000000, '279037'],
];

test('codes match the RFC 6238 test vectors', () => {
  for (const [seconds, code] of RFC_VECTORS) assert.equal(hotp(RFC_KEY, Math.floor(seconds / 30)), code, `T=${seconds}`);
});

test('base32 round-trips and matches the RFC key encoding', () => {
  assert.equal(base32Encode(RFC_KEY), 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.deepEqual(base32Decode('gezd gnbv gy3t qojq gezd gnbv gy3t qojq'), RFC_KEY);
  const secret = generateTotpSecret();
  assert.match(secret, /^[A-Z2-7]{32}$/);
  assert.equal(base32Encode(base32Decode(secret)), secret);
});

test('a code is accepted for the current step and one step either side, and only once', () => {
  const secret = base32Encode(RFC_KEY);
  const now = 1234567890 * 1000;
  const step = totpCounter(now);
  assert.equal(verifyTotp(secret, '005924', null, now), step);
  assert.equal(verifyTotp(secret, '005924', step, now), null, 'Same code cannot be used twice');
  assert.equal(verifyTotp(secret, hotp(RFC_KEY, step - 1), null, now), step - 1, 'Previous step allowed (clock drift)');
  assert.equal(verifyTotp(secret, hotp(RFC_KEY, step + 1), null, now), step + 1, 'Next step allowed (clock drift)');
  assert.equal(verifyTotp(secret, hotp(RFC_KEY, step - 2), null, now), null, 'Older codes refused');
  assert.equal(verifyTotp(secret, '000000', null, now), null);
  assert.equal(verifyTotp(secret, '12345', null, now), null, 'Wrong length refused');
  assert.equal(verifyTotp(secret, 'abcdef', null, now), null);
  assert.equal(verifyTotp(secret, '005 924', null, now), step, 'Spaces typed in the middle are ignored');
});

test('secrets are encrypted and need the same key to decrypt', () => {
  const secret = generateTotpSecret();
  const stored = encryptSecret(secret, 'a-long-master-secret-of-32-characters!');
  assert.ok(!stored.includes(secret), 'Secret not stored in clear text');
  assert.notEqual(stored, encryptSecret(secret, 'a-long-master-secret-of-32-characters!'), 'Random IV each time');
  assert.equal(decryptSecret(stored, 'a-long-master-secret-of-32-characters!'), secret);
  assert.throws(() => decryptSecret(stored, 'a-different-master-secret-32-chars!!'));
  const [v, iv, tag, data] = stored.split('.');
  const tampered = [v, iv, tag, `${data.slice(0, -2)}AA`].join('.');
  assert.throws(() => decryptSecret(tampered, 'a-long-master-secret-of-32-characters!'), 'Tampering is detected');
});

test('recovery codes are distinct, readable and hashed case/dash-insensitively', () => {
  const codes = generateRecoveryCodes();
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, 10);
  for (const code of codes) assert.match(code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  assert.equal(hashRecoveryCode(codes[0]), hashRecoveryCode(codes[0].toLowerCase().replace('-', ' ')));
  assert.notEqual(hashRecoveryCode(codes[0]), hashRecoveryCode(codes[1]));
});

test('otpauth link carries issuer, account and settings for the app', () => {
  const uri = otpauthUri('JBSWY3DPEHPK3PXP', 'dr.meena', 'Medora HMS');
  assert.ok(uri.startsWith('otpauth://totp/Medora%20HMS%3Adr.meena?'));
  const params = new URL(uri).searchParams;
  assert.equal(params.get('secret'), 'JBSWY3DPEHPK3PXP');
  assert.equal(params.get('issuer'), 'Medora HMS');
  assert.equal(params.get('digits'), '6');
  assert.equal(params.get('period'), '30');
});
