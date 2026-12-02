import {
  sessionInventoryQuerySchema,
  sessionRevocationSchema,
  type SessionSummary,
} from '@tender/contracts';
import { SessionService, SessionUnauthorized } from './session.service.js';

export class SessionChanged extends Error {}
type SessionRow = {
  id: string;
  created_at: Date;
  updated_at: Date;
  expires_at: Date;
  user_agent: string | null;
};
function summary(row: SessionRow, currentId: string): SessionSummary {
  const ua = row.user_agent ?? '';
  const device = /Android/i.test(ua)
    ? 'android'
    : /iPhone|iPad|iPod|Macintosh.*Mobile/i.test(ua)
      ? 'ios'
      : /Windows/i.test(ua)
        ? 'windows'
        : /Macintosh|Mac OS/i.test(ua)
          ? 'macos'
          : /Linux/i.test(ua)
            ? 'linux'
            : 'unknown';
  const browser = /Edg(?:e|A|iOS)?\//i.test(ua)
    ? 'edge'
    : /Firefox\/|FxiOS\//i.test(ua)
      ? 'firefox'
      : /Chrome\/|CriOS\//i.test(ua)
        ? 'chrome'
        : /Safari\//i.test(ua)
          ? 'safari'
          : 'unknown';
  return {
    id: row.id,
    current: row.id === currentId,
    createdAt: row.created_at.toISOString(),
    lastActiveAt: row.updated_at.toISOString(),
    expiresAt: row.expires_at.toISOString(),
    device,
    browser,
  };
}
export class SessionManagementService {
  constructor(private readonly sessions: SessionService) {}
  async list(input: unknown, headers: Headers) {
    const data = sessionInventoryQuerySchema.parse(input);
    const result = await this.sessions.withCurrent(headers, false, async (client, identity) => {
      if (data.expectedSessionId !== identity.id) throw new SessionChanged();
      const current = (
        await client.query<SessionRow>(
          `SELECT id,created_at,updated_at,expires_at,user_agent FROM auth_session WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND expires_at>clock_timestamp()`,
          [identity.id, identity.userId],
        )
      ).rows[0];
      if (!current) throw new SessionUnauthorized();
      const rows = (
        await client.query<SessionRow>(
          `SELECT id,created_at,updated_at,expires_at,user_agent FROM auth_session WHERE user_id=$1 AND id<>$2 AND revoked_at IS NULL AND expires_at>clock_timestamp() AND ($3::text IS NULL OR id>$3) ORDER BY id LIMIT 21`,
          [identity.userId, identity.id, data.after ?? null],
        )
      ).rows;
      const page = rows.slice(0, 20);
      return {
        actor: { userId: identity.userId, sessionId: identity.id },
        current: summary(current, identity.id),
        sessions: page.map((row) => summary(row, identity.id)),
        nextCursor: rows.length > 20 ? page.at(-1)!.id : null,
      };
    });
    return result.data;
  }
  async revoke(input: unknown, headers: Headers) {
    const data = sessionRevocationSchema.parse(input);
    const result = await this.sessions.withCurrent(headers, false, async (client, identity) => {
      if (data.expectedSessionId !== identity.id) throw new SessionChanged();
      if (data.mode === 'one' && data.sessionId === identity.id)
        return { status: 'use-sign-out' as const };
      if (data.mode === 'others') await this.sessions.mutate(client, identity, 'others');
      else await this.sessions.revokeBoundSessions(client, identity.userId, [data.sessionId]);
      const valid = (
        await client.query(
          `SELECT id FROM auth_session WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL AND expires_at>clock_timestamp()`,
          [identity.id, identity.userId],
        )
      ).rowCount;
      if (valid !== 1) throw new SessionUnauthorized();
      const remaining = (
        await client.query(
          `SELECT id FROM auth_session WHERE user_id=$1 AND id<>$2 AND revoked_at IS NULL AND expires_at>clock_timestamp() AND ($3::text IS NULL OR id=$3) LIMIT 1`,
          [identity.userId, identity.id, data.mode === 'one' ? data.sessionId : null],
        )
      ).rowCount;
      if (remaining) throw new Error('Session revocation did not complete');
      return {
        status: 'revoked' as const,
        actor: { userId: identity.userId, sessionId: identity.id },
        target: data,
      };
    });
    return result.data;
  }
}
