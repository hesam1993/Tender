import type { PoolClient } from '@tender/database';
import type { SignOutContext } from '@tender/contracts';
import { registrationAuth } from './better-auth.js';
import type { SessionIdentity } from './session.service.js';

// Preserve exact installation/user ancestry whenever a live descendant gains time.
// Caller owns the transaction and account lock; this never extends a login session.
export async function retainLogoutAncestors(
  client: PoolClient,
  identity: SessionIdentity,
  expiresAt: string,
) {
  await client.query(
    `WITH RECURSIVE ancestors AS (
    SELECT installation_id,session_id,rotated_from_session_id FROM auth_logout_binding
      WHERE user_id=$1 AND session_id=$2
    UNION
    SELECT b.installation_id,b.session_id,b.rotated_from_session_id
      FROM auth_logout_binding b JOIN ancestors a
      ON b.session_id=a.rotated_from_session_id AND b.installation_id=a.installation_id
      WHERE b.user_id=$1
  ) UPDATE auth_logout_binding SET expires_at=GREATEST(expires_at,$3::timestamptz+interval '30 days')
    WHERE user_id=$1 AND (installation_id,session_id) IN
      (SELECT installation_id,session_id FROM ancestors)`,
    [identity.userId, identity.id, expiresAt],
  );
}

// Caller owns the transaction and account lock. No body IDs authorize these bindings.
export async function bindLogoutContext(
  client: PoolClient,
  auth: ReturnType<typeof registrationAuth>,
  headers: Headers,
  identity: SessionIdentity,
  expiresAt: string,
) {
  const existing = (
    await client.query(
      'SELECT installation_id FROM auth_logout_binding WHERE session_id=$1 ORDER BY installation_id LIMIT 1',
      [identity.id],
    )
  ).rows[0];
  const proof = await auth.api.logoutCookies({
    headers,
    body: {
      create: true,
      expire: false,
      ...(existing ? { fallbackInstallationId: existing.installation_id as string } : {}),
    },
    returnHeaders: true,
  });
  const installationId = proof.response.installationId;
  if (!installationId) throw new Error('Logout installation unavailable');
  await client.query(
    `INSERT INTO auth_logout_binding (installation_id,session_id,user_id,expires_at)
    VALUES ($1,$2,$3,$4::timestamptz+interval '30 days') ON CONFLICT (installation_id,session_id)
    DO UPDATE SET expires_at=GREATEST(auth_logout_binding.expires_at,EXCLUDED.expires_at)`,
    [installationId, identity.id, identity.userId, expiresAt],
  );
  await retainLogoutAncestors(client, identity, expiresAt);
  return {
    context: {
      installationId,
      sessionId: identity.id,
      userId: identity.userId,
    } satisfies SignOutContext,
    cookies: proof.headers.getSetCookie(),
  };
}

export async function bindRotation(
  client: PoolClient,
  original: SignOutContext,
  sessionId: string,
  expiresAt: string,
): Promise<SignOutContext> {
  await client.query(
    `INSERT INTO auth_logout_binding
    (installation_id,session_id,user_id,expires_at,rotated_from_session_id)
    VALUES ($1,$2,$3,$4::timestamptz+interval '30 days',$5)`,
    [original.installationId, sessionId, original.userId, expiresAt, original.sessionId],
  );
  // Retained ancestors let old pending intents finish even after physical session cleanup.
  await retainLogoutAncestors(client, { id: sessionId, userId: original.userId }, expiresAt);
  const valid = (
    await client.query(
      `SELECT b.session_id FROM auth_logout_binding b
    JOIN auth_logout_binding p ON p.session_id=b.rotated_from_session_id
      AND p.installation_id=b.installation_id AND p.user_id=b.user_id
    WHERE b.installation_id=$1 AND b.user_id=$2 AND b.session_id=$3 AND b.rotated_from_session_id=$4
      AND b.expires_at>=$5::timestamptz+interval '30 days'
      AND p.expires_at>=$5::timestamptz+interval '30 days'`,
      [original.installationId, original.userId, sessionId, original.sessionId, expiresAt],
    )
  ).rowCount;
  if (valid !== 1) throw new Error('Rotation logout binding failed');
  return { ...original, sessionId };
}
