import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Two-step sign-in with an authenticator app (TOTP, RFC 6238).
 * - totp_secret: the shared secret, encrypted (AES-256-GCM); set during setup, kept after enabling.
 * - totp_enabled_at: when the user confirmed a code; NULL means two-step sign-in is off.
 * - totp_last_counter: the last 30-second step that was accepted, so a code cannot be used twice.
 * - totp_recovery_codes: JSON list of SHA-256 hashes of the unused one-time recovery codes.
 */
export class TwoFactorAuth1797480000000 implements MigrationInterface {
  name = 'TwoFactorAuth1797480000000';
  public async up(q: QueryRunner): Promise<void> {
    if (await q.hasColumn('users', 'totp_secret')) return;
    await q.query(`ALTER TABLE users
      ADD COLUMN totp_secret varchar(255) NULL,
      ADD COLUMN totp_enabled_at timestamp NULL,
      ADD COLUMN totp_last_counter bigint UNSIGNED NULL,
      ADD COLUMN totp_recovery_codes text NULL`);
  }
  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE users
      DROP COLUMN totp_recovery_codes,
      DROP COLUMN totp_last_counter,
      DROP COLUMN totp_enabled_at,
      DROP COLUMN totp_secret`);
  }
}
