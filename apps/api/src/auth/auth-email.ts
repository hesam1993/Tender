import { randomBytes, randomUUID } from 'node:crypto';
import { type PoolClient, createDatabase } from '@tender/database';
import { digestEmailLinkToken } from './email-link-token.js';
import { lockAuthEmail } from './auth-locks.js';

export class AuthRateLimit extends Error {
  constructor(readonly retryAfter: number) {
    super('auth request limited');
  }
}

async function retryAfter(client: PoolClient, scope: string, limit: number, cooldown: number) {
  const result = await client.query<{ retry: number }>(
    `SELECT GREATEST(
      CASE WHEN count(*) >= $2 THEN EXTRACT(EPOCH FROM min(created_at) + interval '1 hour' - clock_timestamp()) ELSE 0 END,
      COALESCE(EXTRACT(EPOCH FROM max(created_at) + $3 * interval '1 second' - clock_timestamp()), 0), 0
    ) AS retry FROM auth_email_request WHERE scope = $1 AND created_at > clock_timestamp() - interval '1 hour'`,
    [scope, limit, cooldown],
  );
  return Math.ceil(Number(result.rows[0]?.retry ?? 0));
}

// Caller holds the shared IP or normalized email lock in its transaction.
async function admitAuthEmail(client: PoolClient, scope: string, limit: number, cooldown: number) {
  const retry = await retryAfter(client, scope, limit, cooldown);
  if (retry > 0) throw new AuthRateLimit(retry);
  await client.query(
    'INSERT INTO auth_email_request (id, scope, created_at) VALUES ($1, $2, clock_timestamp())',
    [randomUUID(), scope],
  );
  return retryAfter(client, scope, limit, cooldown);
}

// Keep the committed IP admission separate from address/issuance rollback, for every purpose.
async function admitAuthEmailIp(client: PoolClient, ip: string) {
  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`ip:${ip}`]);
  const retry = await admitAuthEmail(client, `ip:${ip}`, 100, 0);
  await client.query('COMMIT');
  return retry;
}

async function issueAuthEmail(
  client: PoolClient,
  email: string,
  userId: string,
  origin: string,
  purpose: 'verification' | 'password-reset',
) {
  const reset = purpose === 'password-reset';
  const url = new URL(reset ? '/password/reset' : '/verify-email', origin);
  url.hash = randomBytes(32).toString('base64url');
  const digest = digestEmailLinkToken(url.hash.slice(1));
  // One database cutoff is shared exactly by the current link and its durable mail.
  await client.query(
    `WITH issued AS (
      INSERT INTO auth_email_link (email, purpose, token_hash, user_id, expires_at)
      VALUES ($1, $2, $3, $4, clock_timestamp() + $5 * interval '1 second')
      ON CONFLICT (email, purpose) DO UPDATE SET token_hash = EXCLUDED.token_hash,
        user_id = EXCLUDED.user_id, expires_at = EXCLUDED.expires_at
      RETURNING expires_at
    )
    INSERT INTO auth_mail_outbox (id, version, recipient, url, token_hash, expires_at)
    SELECT $6, $7, $1, $8, $3, expires_at FROM issued`,
    [
      email,
      purpose,
      digest,
      userId,
      reset ? 1800 : 86400,
      randomUUID(),
      reset ? 2 : 1,
      url.toString(),
    ],
  );
}

// Account preparation varies between registration and recovery. Everything else belongs here.
// The normalized email comes from the caller's validated contract. The callback shares the
// address transaction so account creation cannot commit without its newest link and outbox.
export async function requestAuthEmail(
  database: ReturnType<typeof createDatabase>,
  request: {
    email: string;
    ip: string;
    origin: string;
    purpose: 'verification' | 'password-reset';
  },
  prepareAccount: (client: PoolClient) => Promise<string | undefined>,
) {
  const client = await database.pool.connect();
  const { email, ip, origin, purpose } = request;
  try {
    const ipRetryAfter = await admitAuthEmailIp(client, ip);
    await client.query('BEGIN');
    await lockAuthEmail(client, email);
    const scope = purpose === 'verification' ? 'verify' : 'reset';
    const addressRetryAfter = await admitAuthEmail(client, `${scope}:${email}`, 3, 60);
    const userId = await prepareAccount(client);
    if (userId) await issueAuthEmail(client, email, userId, origin, purpose);
    await client.query('COMMIT');
    return Math.max(ipRetryAfter, addressRetryAfter);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
