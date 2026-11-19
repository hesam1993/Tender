import { createDatabase } from '@tender/database';
import { authEmailSchema, passwordRecoveryAccepted } from '@tender/contracts';
import { lockAuthEmail } from './auth-locks.js';
import { admitAuthEmail, admitAuthEmailIp, issueAuthEmail } from './auth-email.js';

export class PasswordRecoveryService {
  constructor(
    private readonly database: ReturnType<typeof createDatabase>,
    private readonly publicOrigin: string,
  ) {}

  async submit(input: unknown, ip: string) {
    const { email } = authEmailSchema.parse(input);
    const client = await this.database.pool.connect();
    try {
      const ipRetryAfter = await admitAuthEmailIp(client, ip);
      await client.query('BEGIN');
      await lockAuthEmail(client, email);
      const addressRetryAfter = await admitAuthEmail(client, `reset:${email}`, 3, 60);
      // Recovery never verifies an email or clears a restriction. AUTH-08 owns consumption.
      const result = await client.query<{ id: string }>(
        `SELECT u.id FROM auth_user u WHERE u.email = $1 AND EXISTS (
          SELECT 1 FROM auth_account a WHERE a.user_id = u.id
            AND a.provider_id = 'credential' AND a.password IS NOT NULL
        ) FOR UPDATE OF u`,
        [email],
      );
      if (result.rows[0])
        await issueAuthEmail(client, email, result.rows[0].id, this.publicOrigin, 'password-reset');
      await client.query('COMMIT');
      return { ...passwordRecoveryAccepted, retryAfter: Math.max(ipRetryAfter, addressRetryAfter) };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
