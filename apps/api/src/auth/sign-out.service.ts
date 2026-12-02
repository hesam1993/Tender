import { createDatabase } from '@tender/database';
import { signOutIntentSchema } from '@tender/contracts';
import { bindLogoutContext } from './logout-binding.js';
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
        return bindLogoutContext(
          client,
          registrationAuth(client, this.secret, this.origin),
          headers,
          identity,
          account.session.expiresAt,
        );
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
      const owner = (
        await client.query('SELECT id FROM auth_user WHERE id=$1 FOR UPDATE', [intent.userId])
      ).rows[0];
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
      let targets = [intent.sessionId];
      if (bound) {
        const chain = await client.query(
          `WITH RECURSIVE successors AS (
          SELECT session_id FROM auth_logout_binding WHERE installation_id=$1 AND user_id=$2
            AND session_id=$3 AND expires_at>clock_timestamp()
          UNION
          SELECT b.session_id FROM auth_logout_binding b JOIN successors s ON b.rotated_from_session_id=s.session_id
            WHERE b.installation_id=$1 AND b.user_id=$2 AND b.expires_at>clock_timestamp()
        ) SELECT session_id FROM successors`,
          [intent.installationId, intent.userId, intent.sessionId],
        );
        targets = chain.rows.map((row) => row.session_id as string);
      }
      if (owner) await this.sessions.revokeBoundSessions(client, intent.userId, targets);
      const expireIncoming =
        matches || (bound && current?.user_id === intent.userId && targets.includes(current.id));
      const cookies = expireIncoming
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
