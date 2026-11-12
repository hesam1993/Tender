import { randomBytes, randomUUID } from 'node:crypto';
import { createDatabase, type PoolClient } from '@tender/database';
import { authAccepted, signupSchema, authEmailSchema } from '@tender/contracts';
import { registrationAuth } from './better-auth.js';
import { digestEmailLinkToken } from './email-link-token.js';
import { lockAuthEmail } from './auth-locks.js';

export class AuthRateLimit extends Error {
  constructor(readonly retryAfter: number) {
    super('auth request limited');
  }
}

export class RegistrationService {
  constructor(
    private readonly database: ReturnType<typeof createDatabase>,
    private readonly secret: string,
    private readonly publicOrigin: string,
  ) {}
  async submit(input: unknown, ip: string, resend = false) {
    const data = resend ? authEmailSchema.parse(input) : signupSchema.parse(input);
    // Hashing occurs for duplicates too (Better Auth), reducing credential timing differences.
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      // Lock IP then address consistently across all instances/purposes; no in-memory counters.
      await this.lock(client, `ip:${ip}`);
      const ipRetryAfter = await this.admit(client, `ip:${ip}`, 100, 0);
      await client.query('COMMIT');
      await client.query('BEGIN');
      await lockAuthEmail(client, data.email);
      const addressRetryAfter = await this.admit(client, `verify:${data.email}`, 3, 60);
      if (!resend && 'password' in data && typeof data.password === 'string') {
        const auth = registrationAuth(client, this.secret, this.publicOrigin);
        // Internal empty name satisfies the library; EP-02 owns the actual display name.
        await auth.api.signUpEmail({
          body: { email: data.email, password: data.password, name: '' },
        });
      }
      const result = await client.query<{ id: string; email_verified: boolean }>(
        'SELECT id, email_verified FROM auth_user WHERE email = $1 FOR UPDATE',
        [data.email],
      );
      const user = result.rows[0];
      if (user && !user.email_verified) await this.issue(client, data.email, user.id);
      await client.query('COMMIT');
      return { ...authAccepted, retryAfter: Math.max(ipRetryAfter, addressRetryAfter) };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
  private async lock(client: PoolClient, key: string) {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key]);
  }
  private async retryAfter(client: PoolClient, scope: string, limit: number, cooldown: number) {
    const result = await client.query<{ retry: number }>(
      `
      SELECT GREATEST(
        CASE WHEN count(*) >= $2 THEN EXTRACT(EPOCH FROM min(created_at) + interval '1 hour' - clock_timestamp()) ELSE 0 END,
        COALESCE(EXTRACT(EPOCH FROM max(created_at) + $3 * interval '1 second' - clock_timestamp()), 0), 0
      ) AS retry FROM auth_email_request WHERE scope = $1 AND created_at > clock_timestamp() - interval '1 hour'`,
      [scope, limit, cooldown],
    );
    return Math.ceil(Number(result.rows[0]?.retry ?? 0));
  }
  private async admit(client: PoolClient, scope: string, limit: number, cooldown: number) {
    const retry = await this.retryAfter(client, scope, limit, cooldown);
    if (retry > 0) throw new AuthRateLimit(retry);
    await client.query(
      'INSERT INTO auth_email_request (id, scope, created_at) VALUES ($1, $2, clock_timestamp())',
      [randomUUID(), scope],
    );
    // Report next eligibility on accepted requests too, including the hourly cap.
    return this.retryAfter(client, scope, limit, cooldown);
  }
  private async issue(client: PoolClient, email: string, userId: string) {
    const token = randomBytes(32).toString('base64url');
    const digest = digestEmailLinkToken(token);
    const url = new URL('/verify-email', this.publicOrigin);
    // Fragment avoids tokens in proxy access logs; UI sends it in a POST body.
    url.hash = token;
    await client.query(
      `INSERT INTO auth_email_link (email, purpose, token_hash, user_id, expires_at)
      VALUES ($1, 'verification', $2, $3, clock_timestamp() + interval '24 hours')
      ON CONFLICT (email, purpose) DO UPDATE SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at`,
      [email, digest, userId],
    );
    await client.query(
      `INSERT INTO auth_mail_outbox (id, recipient, url, token_hash, expires_at)
      VALUES ($1, $2, $3, $4, clock_timestamp() + interval '24 hours')`,
      [randomUUID(), email, url.toString(), digest],
    );
  }
}
