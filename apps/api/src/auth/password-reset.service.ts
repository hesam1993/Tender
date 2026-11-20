import { createDatabase, type PoolClient } from '@tender/database';
import {
  passwordResetCheckSchema,
  passwordResetSchema,
  type PasswordResetResult,
} from '@tender/contracts';
import { hashPassword } from 'better-auth/crypto';
import { lockAuthEmail } from './auth-locks.js';
import { digestEmailLinkToken } from './email-link-token.js';
import { registrationAuth } from './better-auth.js';
import { SessionService } from './session.service.js';

export class PasswordResetService {
  constructor(
    private readonly database: ReturnType<typeof createDatabase>,
    private readonly sessions: SessionService,
    private readonly secret: string,
    private readonly origin: string,
  ) {}
  private async candidate(client: PoolClient, digest: string) {
    return (
      await client.query<{ email: string; user_id: string }>(
        `SELECT l.email,l.user_id FROM auth_email_link l JOIN auth_user u ON u.id=l.user_id AND u.email=l.email
       WHERE l.token_hash=$1 AND l.purpose='password-reset' AND l.expires_at>clock_timestamp()`,
        [digest],
      )
    ).rows[0];
  }
  async inspect(input: unknown) {
    const { token } = passwordResetCheckSchema.parse(input);
    const client = await this.database.pool.connect();
    try {
      const result = await client.query(
        `SELECT 1 FROM auth_email_link l JOIN auth_user u ON u.id=l.user_id AND u.email=l.email
         JOIN auth_account a ON a.user_id=u.id AND a.provider_id='credential' AND a.account_id=u.id
         WHERE l.token_hash=$1 AND l.purpose='password-reset' AND l.expires_at>clock_timestamp()
         AND a.password IS NOT NULL AND a.password<>''`,
        [digestEmailLinkToken(token)],
      );
      return { valid: result.rowCount === 1 };
    } finally {
      client.release();
    }
  }
  async submit(
    input: unknown,
    headers: Headers,
  ): Promise<{ data: PasswordResetResult; cookies: string[] }> {
    const data = passwordResetSchema.parse(input);
    const digest = digestEmailLinkToken(data.token);
    const client = await this.database.pool.connect();
    try {
      // Hash before long-held locks; this read is only a hint, never authorization.
      const initial = await this.candidate(client, digest);
      if (!initial) return { data: { status: 'invalid' }, cookies: [] };
      const hash = await hashPassword(data.newPassword);
      await client.query('BEGIN');
      await lockAuthEmail(client, initial.email);
      const owner = (
        await client.query('SELECT id,email FROM auth_user WHERE id=$1 FOR UPDATE', [
          initial.user_id,
        ])
      ).rows[0];
      const current = await this.candidate(client, digest);
      if (
        !owner ||
        owner.email !== initial.email ||
        current?.user_id !== owner.id ||
        current?.email !== owner.email
      ) {
        await client.query('ROLLBACK');
        return { data: { status: 'invalid' }, cookies: [] };
      }
      const credential = (
        await client.query(
          `SELECT id,password FROM auth_account WHERE user_id=$1 AND provider_id='credential' AND account_id=$1 FOR UPDATE`,
          [owner.id],
        )
      ).rows[0];
      if (!credential?.password) {
        await client.query('ROLLBACK');
        return { data: { status: 'invalid' }, cookies: [] };
      }
      const auth = registrationAuth(client, this.secret, this.origin);
      const replaced = await auth.api.replaceRecoveryCredential({
        body: {
          userId: owner.id,
          hash,
          password: data.newPassword,
          currentHash: credential.password,
        },
      });
      if (replaced.unchanged) {
        await client.query('ROLLBACK');
        return { data: { status: 'unchanged' }, cookies: [] };
      }
      const written = (
        await client.query('SELECT password FROM auth_account WHERE id=$1', [credential.id])
      ).rows[0];
      if (written?.password !== hash) throw new Error('Recovery credential write failed');
      // Signed incoming cookie plus persisted ownership, including expired/revoked sessions.
      const proof = await auth.api.logoutCookies({
        headers,
        body: { create: false, expire: false },
      });
      const incoming =
        proof.sessionToken &&
        (
          await client.query('SELECT user_id FROM auth_session WHERE token=$1', [
            proof.sessionToken,
          ])
        ).rows[0];
      const incomingSessionInvalidated = incoming?.user_id === owner.id;
      const cookies = incomingSessionInvalidated
        ? (
            await auth.api.logoutCookies({
              headers,
              body: { create: false, expire: true },
              returnHeaders: true,
            })
          ).headers.getSetCookie()
        : [];
      await this.sessions.revokeAllForRecovery(client, owner.id);
      // Final DB-time predicate also rejects expiry during hashing, account/session waits or writes.
      const consumed = await client.query(
        `DELETE FROM auth_email_link WHERE token_hash=$1 AND purpose='password-reset'
         AND user_id=$2 AND email=$3 AND expires_at>clock_timestamp() RETURNING user_id`,
        [digest, owner.id, owner.email],
      );
      if (consumed.rowCount !== 1) {
        await client.query('ROLLBACK');
        return { data: { status: 'invalid' }, cookies: [] };
      }
      await client.query('COMMIT');
      return {
        data: {
          status: 'reset',
          destination: '/signin',
          userId: owner.id,
          incomingSessionInvalidated,
        },
        cookies,
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
