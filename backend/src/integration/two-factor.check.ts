import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import type { CheckContext } from './context.js';
import { base32Decode, hotp, totpCounter } from '../shared/utils/totp.js';

/** Two-step sign-in: setup, sign-in with a code, no replay, recovery codes, wrong-code limit, admin reset. */
export default async function check(ctx: CheckContext) {
  const tag = Date.now().toString().slice(-6);
  const username = `twostep_${tag}`;
  const password = 'TwoStep!Pass123';
  const hash = await bcrypt.hash(password, 10);
  const inserted = await ctx.dataSource.query('INSERT INTO users (username, password_hash, full_name, is_active, is_super_admin, session_version) VALUES (?, ?, ?, 1, 0, 1)', [username, hash, 'Two Step Tester']);
  const userId = Number(inserted.insertId);
  const signIn = (body: Record<string, unknown> = {}) => ctx.requestAs(null, 'POST', '/api/auth/login', { username, password, ...body });

  // Off by default: password alone signs in.
  const plain = await signIn();
  assert.equal(plain.status, 200);
  assert.equal(plain.data.twoFactorRequired, false);
  const session: string = plain.data.token;
  assert.equal((await ctx.requestAs(session, 'GET', '/api/auth/two-step')).data.enabled, false);

  // Setup: a secret and a QR code; nothing changes until a code confirms it.
  const setup = await ctx.requestAs(session, 'POST', '/api/auth/two-step/setup');
  assert.equal(setup.status, 200, setup.message);
  assert.match(setup.data.secret, /^[A-Z2-7]{32}$/);
  assert.ok(setup.data.qrSvg.includes('<svg'), 'QR code for the phone');
  assert.ok(setup.data.otpauthUri.startsWith('otpauth://totp/'));
  const [stored] = await ctx.dataSource.query('SELECT totp_secret AS s, totp_enabled_at AS e FROM users WHERE id = ?', [userId]);
  assert.ok(stored.s && !String(stored.s).includes(setup.data.secret), 'Secret stored encrypted');
  assert.equal(stored.e, null, 'Not on until confirmed');
  assert.equal((await signIn()).data.twoFactorRequired, false, 'Unconfirmed setup does not change sign-in');

  const key = base32Decode(setup.data.secret);
  const step = totpCounter();
  assert.equal((await ctx.requestAs(session, 'POST', '/api/auth/two-step/enable', { code: '000000' === hotp(key, step) ? '111111' : '000000' })).status, 422, 'Wrong confirmation code refused');
  const enabled = await ctx.requestAs(session, 'POST', '/api/auth/two-step/enable', { code: hotp(key, step - 1) });
  assert.equal(enabled.status, 200, enabled.message);
  const recoveryCodes: string[] = enabled.data.recoveryCodes;
  assert.equal(recoveryCodes.length, 10);
  assert.equal((await ctx.requestAs(session, 'GET', '/api/auth/two-step')).data.recoveryCodesLeft, 10);

  // Sign-in now stops after the password: a challenge, no session token and no cookie.
  const first = await signIn({ rememberMe: true });
  assert.equal(first.status, 200);
  assert.equal(first.data.twoFactorRequired, true);
  assert.equal(first.data.token, undefined, 'No session before the code');
  assert.equal(first.setCookie, null, 'No session cookie before the code');
  const challenge: string = first.data.challenge;
  assert.equal((await ctx.requestAs(challenge, 'GET', '/api/auth/me')).status, 401, 'A challenge is never a session');
  assert.equal((await signIn({ password: 'Wrong!Pass123' })).status, 401, 'Wrong password still refused first');

  // Code step.
  assert.equal((await ctx.requestAs(null, 'POST', '/api/auth/login/two-step', { challenge, code: '123456' === hotp(key, step) ? '654321' : '123456' })).status, 401, 'Wrong code refused');
  const good = await ctx.requestAs(null, 'POST', '/api/auth/login/two-step', { challenge, code: hotp(key, step) });
  assert.equal(good.status, 200, good.message);
  assert.ok(good.data.token, 'Session issued after the code');
  assert.ok(good.setCookie && /Max-Age=2592000/i.test(good.setCookie), 'Remember-me carried through the code step');
  assert.equal((await ctx.requestAs(good.data.token, 'GET', '/api/auth/me')).data.username, username);

  // The same code cannot be used again, even with a new challenge.
  const replay = await ctx.requestAs(null, 'POST', '/api/auth/login/two-step', { challenge: (await signIn()).data.challenge, code: hotp(key, step) });
  assert.equal(replay.status, 401, 'A code works once');

  // Recovery code: works once, then is gone.
  const viaRecovery = await ctx.requestAs(null, 'POST', '/api/auth/login/two-step', { challenge: (await signIn()).data.challenge, code: recoveryCodes[0].toLowerCase() });
  assert.equal(viaRecovery.status, 200, viaRecovery.message);
  assert.equal(viaRecovery.data.usedRecoveryCode, true);
  assert.equal((await ctx.requestAs(null, 'POST', '/api/auth/login/two-step', { challenge: (await signIn()).data.challenge, code: recoveryCodes[0] })).status, 401, 'Recovery code works once');
  assert.equal((await ctx.requestAs(viaRecovery.data.token, 'GET', '/api/auth/two-step')).data.recoveryCodesLeft, 9);

  // Five wrong codes end the challenge.
  const guessed = (await signIn()).data.challenge;
  for (let i = 0; i < 5; i += 1) await ctx.requestAs(null, 'POST', '/api/auth/login/two-step', { challenge: guessed, code: `90000${i}` });
  const locked = await ctx.requestAs(null, 'POST', '/api/auth/login/two-step', { challenge: guessed, code: hotp(key, step + 1) });
  assert.equal(locked.status, 401);
  assert.match(locked.message ?? '', /Too many/);

  // Turning it off needs the password and a code.
  const userSession: string = viaRecovery.data.token;
  assert.equal((await ctx.requestAs(userSession, 'POST', '/api/auth/two-step/disable', { password: 'Wrong!Pass123', code: recoveryCodes[1] })).status, 401);

  // Administrator reset (lost phone): only with users.update; ends the user's sessions.
  ctx.asLimitedUser();
  assert.equal((await ctx.request('POST', `/api/auth/two-step/reset/${userId}`)).status, 403);
  ctx.asAdmin();
  await ctx.ok('POST', `/api/auth/two-step/reset/${userId}`);
  assert.equal((await ctx.requestAs(userSession, 'GET', '/api/auth/me')).status, 401, 'Reset ends existing sessions');
  const after = await signIn();
  assert.equal(after.data.twoFactorRequired, false, 'Password alone works again after reset');
  assert.equal((await ctx.request('POST', '/api/auth/two-step/reset/99999999')).status, 404);

  // The user can turn it on again, then off with password + code.
  const s2 = after.data.token as string;
  const setup2 = await ctx.requestAs(s2, 'POST', '/api/auth/two-step/setup');
  const key2 = base32Decode(setup2.data.secret);
  const now2 = totpCounter();
  assert.equal((await ctx.requestAs(s2, 'POST', '/api/auth/two-step/enable', { code: hotp(key2, now2 - 1) })).status, 200);
  assert.equal((await ctx.requestAs(s2, 'POST', '/api/auth/two-step/setup')).status, 409, 'Setup refused while on');
  assert.equal((await ctx.requestAs(s2, 'POST', '/api/auth/two-step/disable', { password, code: hotp(key2, now2) })).status, 200);
  assert.equal((await signIn()).data.twoFactorRequired, false);

  await ctx.dataSource.query('DELETE FROM users WHERE id = ?', [userId]);
}
