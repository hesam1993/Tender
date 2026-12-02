import { createDatabase, type PoolClient } from '@tender/database';
import type { CurrentAccount } from '@tender/contracts';
import { registrationAuth } from './better-auth.js';
import { bindLogoutContext, bindRotation, retainLogoutAncestors } from './logout-binding.js';

export class SessionUnauthorized extends Error {}
export type SessionIdentity = { id: string; userId: string };
export type SessionMutation = 'current' | 'others' | 'all' | 'rotate-current';

// The account row lock serializes sign-in, account restrictions, renewal and credential mutations.
// Future protected domain mutations execute inside withCurrent's transaction, never on a cached grant.
export class SessionService {
  constructor(
    private readonly database: ReturnType<typeof createDatabase>,
    private readonly secret: string,
    private readonly origin: string,
  ) {}
  async withCurrent<T = CurrentAccount>(
    headers: Headers,
    qualifyingActivity = false,
    action?: (client: PoolClient, identity: SessionIdentity, account: CurrentAccount) => Promise<T>,
  ): Promise<{ data: T; cookies: string[] }> {
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const auth = registrationAuth(client, this.secret, this.origin);
      const initial = await auth.api.getSession({
        headers,
        query: { disableRefresh: true, disableCookieCache: true },
      });
      if (!initial) throw new SessionUnauthorized();
      const user = (
        await client.query(
          'SELECT id,email,email_verified,status FROM auth_user WHERE id=$1 FOR UPDATE',
          [initial.user.id],
        )
      ).rows[0];
      const row = (
        await client.query(
          `SELECT id, user_id, expires_at, updated_at, revoked_at,
          expires_at > clock_timestamp() AS valid FROM auth_session WHERE id=$1 AND token=$2 FOR UPDATE`,
          [initial.session.id, initial.session.token],
        )
      ).rows[0];
      if (
        !user ||
        !user.email_verified ||
        user.status !== 'active' ||
        !row?.valid ||
        row.revoked_at
      )
        throw new SessionUnauthorized();
      // Library refresh happens only for explicit qualifying activity, under the same locks.
      const result = qualifyingActivity
        ? await auth.api.getSession({
            headers,
            returnHeaders: true,
            query: { disableCookieCache: true },
          })
        : { response: initial, headers: new Headers() };
      if (!result.response) throw new SessionUnauthorized();
      const current = qualifyingActivity
        ? result.response.session
        : {
            id: row.id,
            expiresAt: row.expires_at as Date,
            updatedAt: row.updated_at as Date,
          };
      if (qualifyingActivity && current.expiresAt.getTime() > row.expires_at.getTime())
        await retainLogoutAncestors(
          client,
          { id: row.id, userId: user.id },
          current.expiresAt.toISOString(),
        );
      const account: CurrentAccount = {
        user: { id: user.id, email: user.email, emailVerified: true, status: 'active' },
        session: {
          id: current.id,
          expiresAt: current.expiresAt.toISOString(),
          renewedAt: current.updatedAt.toISOString(),
        },
        start: { destination: '/account', onboardingAvailable: false, discoveryAvailable: false },
      };
      const data = action
        ? await action(client, { id: row.id, userId: user.id }, account)
        : (account as T);
      await client.query('COMMIT');
      return { data, cookies: result.headers.getSetCookie() };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
  // Called within the credential-change transaction while its account lock is held.
  // Own every invariant needed for a usable, installation-bound replacement.
  async rotateAfterPasswordChange(
    client: PoolClient,
    identity: SessionIdentity,
    headers: Headers,
    expiresAt: string,
    ip: string,
    userAgent: string,
  ) {
    const auth = registrationAuth(client, this.secret, this.origin);
    await this.mutate(client, identity, 'others');
    const rotated = await this.mutate(client, identity, 'rotate-current');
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
    const original = await bindLogoutContext(client, auth, headers, identity, expiresAt);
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
      previousSessionId: identity.id,
      session: {
        id: fresh.id as string,
        expiresAt: (fresh.expires_at as Date).toISOString(),
        renewedAt: (fresh.updated_at as Date).toISOString(),
      },
      context,
      cookies: [...rotated.cookies, ...original.cookies],
    };
  }
  // Caller holds the account lock and authorized exact installation-bound targets.
  async revokeBoundSessions(client: PoolClient, userId: string, ids: string[]) {
    await client.query(
      `UPDATE auth_session SET revoked_at=COALESCE(revoked_at,clock_timestamp())
      WHERE user_id=$1 AND id=ANY($2::text[])`,
      [userId, ids],
    );
  }
  // Recovery caller holds the account lock and rechecked proof in this same transaction.
  async revokeAllForRecovery(client: PoolClient, userId: string) {
    await client.query(
      'UPDATE auth_session SET revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE user_id=$1',
      [userId],
    );
  }
  // Internal contract for AUTH-06/08/09/10; no public mutation endpoint in AUTH-04.
  // Call inside withCurrent, or an explicitly authorized credential-recovery transaction.
  // Recovery must consume its proof and write credentials in the same transaction.
  async mutate(client: PoolClient, identity: SessionIdentity, mode: SessionMutation) {
    const owner = (
      await client.query('SELECT status,email_verified FROM auth_user WHERE id=$1 FOR UPDATE', [
        identity.userId,
      ])
    ).rows[0];
    if (!owner) throw new SessionUnauthorized();
    if (mode === 'rotate-current') {
      const current = (
        await client.query(
          `SELECT id FROM auth_session WHERE id=$1 AND user_id=$2
        AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR UPDATE`,
          [identity.id, identity.userId],
        )
      ).rows[0];
      if (!current || owner.status !== 'active' || !owner.email_verified)
        throw new SessionUnauthorized();
      const auth = registrationAuth(client, this.secret, this.origin);
      const issued = await auth.api.createManagedSession({
        body: { userId: identity.userId },
        returnHeaders: true,
      });
      await client.query(
        'UPDATE auth_session SET revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE user_id=$1 AND id=$2',
        [identity.userId, identity.id],
      );
      return { id: issued.response.id, cookies: issued.headers.getSetCookie() };
    }
    await client.query(
      `UPDATE auth_session SET revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE user_id=$1
      AND ($2='all' OR ($2='current' AND id=$3) OR ($2='others' AND id<>$3))`,
      [identity.userId, mode, identity.id],
    );
    return { id: identity.id, cookies: [] as string[] };
  }
}
