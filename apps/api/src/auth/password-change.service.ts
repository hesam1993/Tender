import { passwordChangeSchema, type PasswordChangeResult } from '@tender/contracts';
import { hashPassword } from 'better-auth/crypto';
import { registrationAuth } from './better-auth.js';
import { SessionService } from './session.service.js';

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
        const rotated = await this.sessions.rotateAfterPasswordChange(
          client,
          identity,
          headers,
          account.session.expiresAt,
          ip,
          userAgent,
        );
        return {
          data: {
            status: 'changed',
            destination: '/account',
            previousSessionId: rotated.previousSessionId,
            session: rotated.session,
            context: rotated.context,
          } satisfies PasswordChangeResult,
          cookies: rotated.cookies,
        };
      },
    );
    return result.data;
  }
}
