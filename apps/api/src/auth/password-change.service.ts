import { passwordChangeSchema, type PasswordChangeResult } from '@tender/contracts';
import { hashPassword } from 'better-auth/crypto';
import { registrationAuth } from './better-auth.js';
import { SessionService, SessionUnauthorized } from './session.service.js';
import { bindLogoutContext, bindRotation } from './logout-binding.js';

export class PasswordChangeService {
  constructor(
    private readonly sessions: SessionService,
    private readonly secret: string,
    private readonly origin: string,
  ) {}
  async submit(input: unknown, headers: Headers, ip: string, userAgent = '') {
    const data = passwordChangeSchema.parse(input);
    const result = await this.sessions.withCurrent(
      headers,
      false,
      async (client, identity, account) => {
        const outcome = (status: 'session-changed' | 'incorrect-current' | 'unchanged') => ({
          data: { status } as PasswordChangeResult,
          cookies: [] as string[],
        });
        if (identity.id !== data.expectedSessionId) return outcome('session-changed');
        const credential = (
          await client.query(
            `SELECT id,password FROM auth_account
        WHERE user_id=$1 AND provider_id='credential' AND account_id=$1 FOR UPDATE`,
            [identity.userId],
          )
        ).rows[0];
        if (!credential?.password) throw new Error('Canonical credential unavailable');
        const auth = registrationAuth(client, this.secret, this.origin);
        if (
          !(
            await auth.api.verifyManagedPassword({
              body: { password: data.currentPassword, hash: credential.password },
            })
          ).valid
        )
          return outcome('incorrect-current');
        const hash = await hashPassword(data.newPassword);
        const changed = await auth.api.replaceRecoveryCredential({
          body: {
            userId: identity.userId,
            currentHash: credential.password,
            password: data.newPassword,
            hash,
          },
        });
        if (changed.unchanged) return outcome('unchanged');
        const written = (
          await client.query('SELECT password FROM auth_account WHERE id=$1', [credential.id])
        ).rows[0];
        if (written?.password !== hash) throw new Error('Credential replacement failed');
        await this.sessions.mutate(client, identity, 'others');
        const rotated = await this.sessions.mutate(client, identity, 'rotate-current');
        await client.query(
          'UPDATE auth_session SET ip_address=$1,user_agent=$2 WHERE id=$3 AND user_id=$4',
          [ip, userAgent.slice(0, 512), rotated.id, identity.userId],
        );
        const fresh = (
          await client.query(
            `SELECT id,expires_at,updated_at FROM auth_session
        WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND expires_at>clock_timestamp()`,
            [rotated.id, identity.userId],
          )
        ).rows[0];
        const live = (
          await client.query(
            `SELECT count(*)::int AS count FROM auth_session
        WHERE user_id=$1 AND revoked_at IS NULL AND expires_at>clock_timestamp()`,
            [identity.userId],
          )
        ).rows[0];
        if (!fresh || live.count !== 1) throw new Error('Session rotation failed');
        const original = await bindLogoutContext(
          client,
          auth,
          headers,
          identity,
          account.session.expiresAt,
        );
        const context = await bindRotation(
          client,
          original.context,
          fresh.id,
          fresh.expires_at.toISOString(),
        );
        const stillCurrent = (
          await client.query(
            `SELECT id FROM auth_session
          WHERE id=$1 AND user_id=$2 AND expires_at>clock_timestamp()`,
            [identity.id, identity.userId],
          )
        ).rowCount;
        if (stillCurrent !== 1) throw new SessionUnauthorized();
        return {
          data: {
            status: 'changed',
            destination: '/account',
            previousSessionId: identity.id,
            session: {
              id: fresh.id,
              expiresAt: fresh.expires_at.toISOString(),
              renewedAt: fresh.updated_at.toISOString(),
            },
            context,
          } satisfies PasswordChangeResult,
          cookies: [...rotated.cookies, ...original.cookies],
        };
      },
    );
    return result.data;
  }
}
