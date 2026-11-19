import { createDatabase } from '@tender/database';
import { authAccepted, signupSchema, authEmailSchema } from '@tender/contracts';
import { registrationAuth } from './better-auth.js';
import { admitAuthEmail, admitAuthEmailIp, issueAuthEmail } from './auth-email.js';
export { AuthRateLimit } from './auth-email.js';
import { lockAuthEmail } from './auth-locks.js';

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
      const ipRetryAfter = await admitAuthEmailIp(client, ip);
      await client.query('BEGIN');
      await lockAuthEmail(client, data.email);
      const addressRetryAfter = await admitAuthEmail(client, `verify:${data.email}`, 3, 60);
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
      if (user && !user.email_verified)
        await issueAuthEmail(client, data.email, user.id, this.publicOrigin, 'verification');
      await client.query('COMMIT');
      return { ...authAccepted, retryAfter: Math.max(ipRetryAfter, addressRetryAfter) };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
