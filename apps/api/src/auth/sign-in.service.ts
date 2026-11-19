import { randomUUID } from 'node:crypto';
import { APIError } from 'better-auth/api';
import { createDatabase } from '@tender/database';
import { allowedReturnTarget, signInSchema } from '@tender/contracts';
import { AuthRateLimit } from './registration.service.js';
import { lockAuthEmail } from './auth-locks.js';
import { registrationAuth } from './better-auth.js';

export class SignInService {
  constructor(
    private readonly database: ReturnType<typeof createDatabase>,
    private readonly secret: string,
    private readonly origin: string,
  ) {}
  async submit(input: unknown, ip: string, userAgent = '') {
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        `signin-ip:${ip}`,
      ]);
      const ipWindow = (
        await client.query(
          `SELECT count(*)::int AS count,
        GREATEST(1,ceil(extract(epoch FROM min(created_at)+interval '1 minute'-clock_timestamp())))::int AS retry
        FROM auth_signin_attempt WHERE scope=$1 AND created_at>clock_timestamp()-interval '1 minute'`,
          [`ip:${ip}`],
        )
      ).rows[0];
      if (ipWindow.count >= 30) throw new AuthRateLimit(ipWindow.retry);
      await client.query(
        'INSERT INTO auth_signin_attempt (id,scope,created_at) VALUES ($1,$2,clock_timestamp())',
        [randomUUID(), `ip:${ip}`],
      );
      await client.query('COMMIT');
      // Even malformed credential submissions count against the trusted IP budget.
      const parsed = signInSchema.safeParse(input);
      if (!parsed.success) return { status: 'invalid' as const, cookies: [] };
      const data = parsed.data;
      await client.query('BEGIN');
      await lockAuthEmail(client, data.email);
      const cooldown = (
        await client.query(
          `SELECT ceil(extract(epoch FROM "until"-clock_timestamp()))::int AS retry
        FROM auth_signin_cooldown WHERE email=$1 AND "until">clock_timestamp()`,
          [data.email],
        )
      ).rows[0];
      if (cooldown) throw new AuthRateLimit(cooldown.retry);
      const user = (
        await client.query('SELECT id,status FROM auth_user WHERE email=$1 FOR UPDATE', [
          data.email,
        ])
      ).rows[0];
      const auth = registrationAuth(client, this.secret, this.origin);
      let result;
      try {
        result = await auth.api.signInEmail({
          body: { email: data.email, password: data.password },
          headers: new Headers({ 'user-agent': userAgent.slice(0, 512) }),
          returnHeaders: true,
        });
      } catch (error) {
        if (!(error instanceof APIError)) throw error;
        if (error.body?.code === 'EMAIL_NOT_VERIFIED' && user?.status === 'active') {
          await client.query('COMMIT');
          return { status: 'verification-required' as const, cookies: [] };
        }
        if (
          !['INVALID_EMAIL_OR_PASSWORD', 'EMAIL_NOT_VERIFIED', 'PASSWORD_TOO_LONG'].includes(
            error.body?.code ?? '',
          )
        )
          throw error;
      }
      if (!result || user?.status !== 'active') {
        // A valid password for a restricted account must not leave behind a usable session.
        if (result)
          await client.query('DELETE FROM auth_session WHERE token=$1', [result.response.token]);
        await client.query(
          'INSERT INTO auth_signin_attempt (id,scope,created_at) VALUES ($1,$2,clock_timestamp())',
          [randomUUID(), `failure:${data.email}`],
        );
        const count = (
          await client.query(
            `SELECT count(*)::int AS count FROM auth_signin_attempt
          WHERE scope=$1 AND created_at>clock_timestamp()-interval '15 minutes'`,
            [`failure:${data.email}`],
          )
        ).rows[0].count;
        if (count >= 5) {
          await client.query(
            `INSERT INTO auth_signin_cooldown (email,"until") VALUES ($1,clock_timestamp()+interval '15 minutes')
            ON CONFLICT (email) DO UPDATE SET "until"=EXCLUDED."until"`,
            [data.email],
          );
        }
        await client.query('COMMIT');
        if (count >= 5) throw new AuthRateLimit(900);
        return { status: 'invalid' as const, cookies: [] };
      }
      await client.query('UPDATE auth_session SET ip_address=$1 WHERE token=$2', [
        ip,
        result.response.token,
      ]);
      await client.query('DELETE FROM auth_signin_cooldown WHERE email=$1', [data.email]);
      await client.query('COMMIT');
      return {
        status: 'signed-in' as const,
        destination: allowedReturnTarget(data.returnTo, this.origin),
        cookies: result.headers.getSetCookie(),
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
