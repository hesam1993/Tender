import { createDatabase } from '@tender/database';
import { emailVerificationTokenSchema } from '@tender/contracts';
import { digestEmailLinkToken } from './email-link-token.js';
import { lockAuthEmail } from './auth-locks.js';

export class EmailVerificationService {
  constructor(private readonly database: ReturnType<typeof createDatabase>) {}

  async verify(token: unknown): Promise<boolean> {
    const parsed = emailVerificationTokenSchema.safeParse(token);
    if (!parsed.success) return false;
    const digest = digestEmailLinkToken(parsed.data);
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const link = await client.query<{ email: string }>(
        `
        SELECT l.email FROM auth_email_link l
        JOIN auth_user u ON u.id = l.user_id AND u.email = l.email
        WHERE l.token_hash = $1 AND l.purpose = 'verification'`,
        [digest],
      );
      if (!link.rows[0]) {
        await client.query('ROLLBACK');
        return false;
      }
      await lockAuthEmail(client, link.rows[0].email);
      // Re-read after the issuance lock: a newer link may have won while waiting.
      const consumed = await client.query<{ user_id: string }>(
        `
        DELETE FROM auth_email_link l USING auth_user u
        WHERE l.token_hash = $1 AND l.purpose = 'verification'
          AND l.expires_at > clock_timestamp()
          AND u.id = l.user_id AND u.email = l.email
        RETURNING l.user_id`,
        [digest],
      );
      if (!consumed.rows[0]) {
        await client.query('ROLLBACK');
        return false;
      }
      const updated = await client.query(
        `UPDATE auth_user SET email_verified = true, updated_at = clock_timestamp() WHERE id = $1`,
        [consumed.rows[0].user_id],
      );
      if (updated.rowCount !== 1)
        throw new Error('Verification transition did not update its account');
      await client.query('COMMIT');
      return true;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
