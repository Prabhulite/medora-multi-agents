import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { test } from 'node:test';
import { licenseStatus, machineCodeFor, normaliseMachineCode, GRACE_DAYS } from './license.js';
import { manifestText, verifyManifest, type ReleaseManifest } from './cli.js';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const other = generateKeyPairSync('ed25519');
const machine = machineCodeFor('0c3f6a5e-1111-2222-3333-444455556666');
const DAY = 86_400_000;

function issue(fields: Partial<{ machine: string; expiresAt: string | null; product: string }>, key = privateKey) {
  const payload = { v: 1, product: 'medora', licenseId: 'test', hospital: 'Test Hospital', machine, issuedAt: '2026-01-01T00:00:00Z', expiresAt: null, ...fields };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${sign(null, Buffer.from(body), key).toString('base64url')}`;
}

test('machine code is stable, 5 groups of 4, and normalises', () => {
  assert.match(machine, /^([0-9A-F]{4}-){4}[0-9A-F]{4}$/);
  assert.equal(machineCodeFor('0c3f6a5e-1111-2222-3333-444455556666'), machine);
  assert.notEqual(machineCodeFor('another-guid'), machine);
  assert.equal(normaliseMachineCode(` ${machine.toLowerCase().replace(/-/g, ' ')} `), machine);
});

test('a licence for this computer with no end date is valid', () => {
  const s = licenseStatus(issue({}), pem, machine, Date.now());
  assert.equal(s.state, 'valid'); assert.ok(s.canWrite); assert.equal(s.hospital, 'Test Hospital');
});

test('missing, tampered, wrong key, wrong computer or wrong product: locked', () => {
  assert.equal(licenseStatus(null, pem, machine, Date.now()).state, 'missing');
  const good = issue({});
  const [body, sig] = good.split('.');
  const forged = Buffer.from(Buffer.from(body, 'base64url').toString().replace('Test Hospital', 'Other Hospital')).toString('base64url');
  for (const text of [`${forged}.${sig}`, issue({}, other.privateKey), issue({ machine: machineCodeFor('elsewhere') }), issue({ product: 'other' }), 'garbage']) {
    const s = licenseStatus(text, pem, machine, Date.now());
    assert.ok(['invalid'].includes(s.state), `${s.state} for ${text.slice(0, 20)}`);
    assert.equal(s.canRead, false); assert.equal(s.canWrite, false);
    assert.match(s.message ?? '', new RegExp(machine));
  }
});

test('end date: warns, then grace period, then read-only', () => {
  const end = '2027-03-31';
  const endMs = Date.parse(`${end}T23:59:59.999`);
  assert.equal(licenseStatus(issue({ expiresAt: end }), pem, machine, endMs - 90 * DAY).state, 'valid');
  const warn = licenseStatus(issue({ expiresAt: end }), pem, machine, endMs - 10 * DAY);
  assert.equal(warn.state, 'expiring'); assert.ok(warn.canWrite); assert.equal(warn.daysLeft, 10);
  const grace = licenseStatus(issue({ expiresAt: end }), pem, machine, endMs + 3 * DAY);
  assert.equal(grace.state, 'grace'); assert.ok(grace.canWrite);
  const over = licenseStatus(issue({ expiresAt: end }), pem, machine, endMs + (GRACE_DAYS + 1) * DAY);
  assert.equal(over.state, 'expired'); assert.equal(over.canWrite, false); assert.equal(over.canRead, true);
});

test('development copies are not checked', () => {
  assert.equal(licenseStatus(null, pem, '', Date.now(), false).state, 'not-enforced');
});

test('update packages: only accepted when signed with the office key and unchanged', () => {
  const m: ReleaseManifest = { product: 'medora', version: '1.2.0', build: 202611271200, file: 'medora-1.2.0.zip', sha256: 'a'.repeat(64), bytes: 1234, createdAt: '2026-11-27T12:00:00Z', notes: 'Fixes' };
  const signature = sign(null, Buffer.from(manifestText(m)), privateKey).toString('base64url');
  assert.ok(verifyManifest({ ...m, signature }, pem));
  assert.equal(verifyManifest({ ...m, build: m.build + 1, signature }, pem), false, 'changed build number');
  assert.equal(verifyManifest({ ...m, sha256: 'b'.repeat(64), signature }, pem), false, 'swapped package');
  const foreign = sign(null, Buffer.from(manifestText(m)), other.privateKey).toString('base64url');
  assert.equal(verifyManifest({ ...m, signature: foreign }, pem), false, 'signed by someone else');
});
