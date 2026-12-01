import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import QRCode from 'qrcode';
import { randomUUID } from 'node:crypto';
import { AppDataSource } from '../../../config/data-source.js';
import { env } from '../../../config/env.js';
import { User } from '../../../database/entities/index.js';
import { ConflictError, NotFoundError, UnauthorizedError, ValidationError } from '../../../shared/errors/AppError.js';
import {
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  otpauthUri,
  verifyTotp,
} from '../../../shared/utils/totp.js';

const ISSUER = 'Medora HMS';
const CHALLENGE_SECONDS = 300;
const CHALLENGE_MAX_TRIES = 5;

/** Separate key: a challenge must never pass as a session token (authenticate() trusts JWT_SECRET). */
const challengeKey = () => `${env.JWT_SECRET}:two-step-challenge`;
const secretKey = () => env.TOTP_ENCRYPTION_KEY ?? env.JWT_SECRET;

/** Wrong-code counts per challenge (in memory; a challenge lives 5 minutes). */
const challengeTries = new Map<string, { count: number; expires: number }>();

function countTry(jti: string): number {
  const now = Date.now();
  for (const [key, entry] of challengeTries) if (entry.expires < now) challengeTries.delete(key);
  const entry = challengeTries.get(jti) ?? { count: 0, expires: now + CHALLENGE_SECONDS * 1000 };
  entry.count += 1;
  challengeTries.set(jti, entry);
  return entry.count;
}

type SecretRow = Pick<User, 'id' | 'username' | 'passwordHash' | 'sessionVersion' | 'isActive' | 'totpSecret' | 'totpEnabledAt' | 'totpLastCounter' | 'totpRecoveryCodes'>;

async function loadSecrets(userId: number): Promise<SecretRow> {
  const user = await AppDataSource.getRepository(User)
    .createQueryBuilder('user')
    .addSelect(['user.totpSecret', 'user.totpLastCounter', 'user.totpRecoveryCodes'])
    .where('user.id = :id', { id: userId })
    .getOne();
  if (!user) throw new NotFoundError('User not found');
  return user;
}

function readRecoveryHashes(row: SecretRow): string[] {
  try {
    const parsed = JSON.parse(row.totpRecoveryCodes ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export interface ChallengePayload { sub: number; remember: boolean; jti: string; purpose: 'two-step' }

export const twoFactorService = {
  async isEnabled(userId: number): Promise<boolean> {
    const row = await AppDataSource.getRepository(User).findOne({ where: { id: userId }, select: { id: true, totpEnabledAt: true } });
    return Boolean(row?.totpEnabledAt);
  },

  async status(userId: number) {
    const row = await loadSecrets(userId);
    return {
      enabled: Boolean(row.totpEnabledAt),
      enabledAt: row.totpEnabledAt,
      recoveryCodesLeft: row.totpEnabledAt ? readRecoveryHashes(row).length : 0,
    };
  },

  /** Step 1 of setup: a new secret (not active until a code confirms it). */
  async beginSetup(userId: number) {
    const row = await loadSecrets(userId);
    if (row.totpEnabledAt) throw new ConflictError('Two-step sign-in is already on. Turn it off first to move it to a new phone.');
    const secret = generateTotpSecret();
    await AppDataSource.getRepository(User).update({ id: userId }, { totpSecret: encryptSecret(secret, secretKey()), totpLastCounter: null });
    const uri = otpauthUri(secret, row.username, ISSUER);
    const qrSvg = await QRCode.toString(uri, { type: 'svg', errorCorrectionLevel: 'M', margin: 1, width: 220 });
    return { secret, otpauthUri: uri, qrSvg };
  },

  /** Step 2 of setup: the first code from the app turns it on and returns the recovery codes (shown once). */
  async enable(userId: number, code: string) {
    const row = await loadSecrets(userId);
    if (row.totpEnabledAt) throw new ConflictError('Two-step sign-in is already on');
    if (!row.totpSecret) throw new ValidationError('Start setup first');
    const step = verifyTotp(decryptSecret(row.totpSecret, secretKey()), code, null);
    if (step === null) throw new ValidationError('That code is not right. Check the phone clock and try the newest code.');
    const recoveryCodes = generateRecoveryCodes();
    await AppDataSource.getRepository(User).update({ id: userId }, {
      totpEnabledAt: new Date(),
      totpLastCounter: String(step),
      totpRecoveryCodes: JSON.stringify(recoveryCodes.map(hashRecoveryCode)),
    });
    return { recoveryCodes };
  },

  /** The user turns it off: needs the password and a current code (or a recovery code). */
  async disable(userId: number, password: string, code: string) {
    const row = await loadSecrets(userId);
    if (!row.totpEnabledAt) return;
    if (!(await bcrypt.compare(password, row.passwordHash))) throw new UnauthorizedError('Password is incorrect');
    if (!(await this.consumeCode(row, code))) throw new UnauthorizedError('That code is not right');
    await this.clear(userId, false);
  },

  /** New recovery codes (the old ones stop working). Needs a current code. */
  async regenerateRecoveryCodes(userId: number, code: string) {
    const row = await loadSecrets(userId);
    if (!row.totpEnabledAt) throw new ValidationError('Two-step sign-in is off');
    if (!(await this.consumeCode(row, code, false))) throw new UnauthorizedError('That code is not right');
    const recoveryCodes = generateRecoveryCodes();
    await AppDataSource.getRepository(User).update({ id: userId }, { totpRecoveryCodes: JSON.stringify(recoveryCodes.map(hashRecoveryCode)) });
    return { recoveryCodes };
  },

  /** An administrator resets a user who lost their phone; the user's sessions end. */
  async adminReset(userId: number) {
    const user = await AppDataSource.getRepository(User).findOne({ where: { id: userId } });
    if (!user) throw new NotFoundError('User not found');
    await this.clear(userId, true);
  },

  async clear(userId: number, endSessions: boolean) {
    const repo = AppDataSource.getRepository(User);
    await repo.update({ id: userId }, { totpSecret: null, totpEnabledAt: null, totpLastCounter: null, totpRecoveryCodes: null });
    if (endSessions) await repo.increment({ id: userId }, 'sessionVersion', 1);
  },

  /** Accepts an authenticator code (once per 30-second step) or an unused recovery code (once). */
  async consumeCode(row: SecretRow, code: string, allowRecovery = true): Promise<boolean> {
    const repo = AppDataSource.getRepository(User);
    const trimmed = code.trim();
    if (/^\d{6}$/.test(trimmed.replace(/\s/g, '')) && row.totpSecret) {
      const last = row.totpLastCounter === null ? null : Number(row.totpLastCounter);
      const step = verifyTotp(decryptSecret(row.totpSecret, secretKey()), trimmed, last);
      if (step === null) return false;
      // Conditional update: two requests racing with the same code cannot both win.
      const result = await repo.createQueryBuilder().update(User).set({ totpLastCounter: String(step) })
        .where('id = :id AND (totp_last_counter IS NULL OR totp_last_counter < :step)', { id: row.id, step }).execute();
      return (result.affected ?? 0) === 1;
    }
    if (!allowRecovery) return false;
    const hashes = readRecoveryHashes(row);
    const hash = hashRecoveryCode(trimmed);
    if (!hashes.includes(hash)) return false;
    const remaining = hashes.filter((h) => h !== hash);
    const result = await repo.createQueryBuilder().update(User).set({ totpRecoveryCodes: JSON.stringify(remaining) })
      .where('id = :id AND totp_recovery_codes = :old', { id: row.id, old: row.totpRecoveryCodes }).execute();
    return (result.affected ?? 0) === 1;
  },

  issueChallenge(userId: number, remember: boolean): string {
    const payload: ChallengePayload = { sub: userId, remember, jti: randomUUID(), purpose: 'two-step' };
    return jwt.sign(payload, challengeKey(), { expiresIn: CHALLENGE_SECONDS });
  },

  /** Checks the second step; returns the user id and remember-me choice when the code is right. */
  async completeChallenge(challenge: string, code: string): Promise<{ userId: number; remember: boolean; usedRecoveryCode: boolean }> {
    let payload: ChallengePayload;
    try {
      const decoded = jwt.verify(challenge, challengeKey());
      if (typeof decoded === 'string' || (decoded as jwt.JwtPayload).purpose !== 'two-step') throw new Error('bad');
      payload = decoded as unknown as ChallengePayload;
    } catch {
      throw new UnauthorizedError('Sign-in timed out. Enter your username and password again.');
    }
    if (countTry(payload.jti) > CHALLENGE_MAX_TRIES) throw new UnauthorizedError('Too many wrong codes. Enter your username and password again.');
    const row = await loadSecrets(Number(payload.sub));
    if (!row.isActive) throw new UnauthorizedError('Account is inactive');
    if (!row.totpEnabledAt) throw new UnauthorizedError('Two-step sign-in was turned off. Sign in again.');
    const isRecovery = !/^\d{6}$/.test(code.trim().replace(/\s/g, ''));
    if (!(await this.consumeCode(row, code))) throw new UnauthorizedError('That code is not right');
    challengeTries.delete(payload.jti);
    return { userId: row.id, remember: payload.remember === true, usedRecoveryCode: isRecovery };
  },
};
