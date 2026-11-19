import { createDatabase } from '@tender/database';
import { signOutIntentSchema, type SignOutContext } from '@tender/contracts';
import { registrationAuth } from './better-auth.js';
import { SessionService, SessionUnauthorized } from './session.service.js';

export class SignOutService {
  constructor(
    private readonly database: ReturnType<typeof createDatabase>,
    private readonly sessions: SessionService,
    private readonly secret: string,
    private readonly origin: string,
  ) {}
  async context(headers: Headers) {
    const result = await this.sessions.withCurrent(
      headers,
      false,
      async (client, identity, account) => {
        const auth = registrationAuth(client, this.secret, this.origin);
        const existing = (
          await client.query(
            'SELECT installation_id FROM auth_logout_binding WHERE session_id=$1 ORDER BY installation_id LIMIT 1',
            [identity.id],
          )
        ).rows[0];
        const cookies = await auth.api.logoutCookies({
          headers,
          body: {
            create: true,
            expire: false,
            ...(existing ? { fallbackInstallationId: existing.installation_id as string } : {}),
          },
          returnHeaders: true,
        });
        const installationId = cookies.response.installationId;
        if (!installationId) throw new SessionUnauthorized();
        await client.query(
          `INSERT INTO auth_logout_binding (installation_id,session_id,user_id,expires_at)
        VALUES ($1,$2,$3,$4::timestamptz+interval '30 days') ON CONFLICT (installation_id,session_id)
        DO UPDATE SET expires_at=GREATEST(auth_logout_binding.expires_at,EXCLUDED.expires_at)`,
          [installationId, identity.id, identity.userId, account.session.expiresAt],
        );
        return {
          context: {
            installationId,
            sessionId: identity.id,
            userId: identity.userId,
          } satisfies SignOutContext,
          cookies: cookies.headers.getSetCookie(),
        };
      },
    );
    return result.data;
  }
  async submit(input: unknown, headers: Headers) {
    const intent = signOutIntentSchema.parse(input);
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const auth = registrationAuth(client, this.secret, this.origin);
      const proof = await auth.api.logoutCookies({
        headers,
        body: { create: false, expire: false },
      });
      // IDs in the request are correlation only. A signed cookie and persisted binding authorize logout.
      const bound =
        proof.installationId === intent.installationId &&
        (
          await client.query(
            `SELECT session_id FROM auth_logout_binding
        WHERE installation_id=$1 AND session_id=$2 AND user_id=$3 AND expires_at>clock_timestamp()`,
            [proof.installationId, intent.sessionId, intent.userId],
          )
        ).rowCount;
      const current =
        proof.sessionToken &&
        (
          await client.query('SELECT id,user_id FROM auth_session WHERE token=$1', [
            proof.sessionToken,
          ])
        ).rows[0];
      const matches = current?.id === intent.sessionId && current?.user_id === intent.userId;
      if (!bound && !matches) throw new SessionUnauthorized();
      const owner = (
        await client.query('SELECT id FROM auth_user WHERE id=$1 FOR UPDATE', [intent.userId])
      ).rows[0];
      if (owner)
        await this.sessions.mutate(
          client,
          { id: intent.sessionId, userId: intent.userId },
          'current',
        );
      const cookies = matches
        ? (
            await auth.api.logoutCookies({
              headers,
              body: { create: false, expire: true },
              returnHeaders: true,
            })
          ).headers.getSetCookie()
        : [];
      await client.query('COMMIT');
      return { data: { ...intent, status: 'signed-out' as const }, cookies };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
