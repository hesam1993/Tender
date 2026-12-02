import test from 'node:test';
import assert from 'node:assert/strict';
import { SessionService } from '../dist/auth/session.service.js';

// A replacement must pass the complete operation's postconditions, even if issuance succeeds.
for (const [label, rows] of [
  ['missing replacement', [undefined, { count: 1 }]],
  ['surviving other session', [{ id: 'replacement' }, { count: 2 }]],
]) {
  test(`rotation refuses ${label} before creating logout bindings`, async () => {
    const sessions = new SessionService(
      {},
      'test-secret-with-more-than-thirty-two-characters',
      'https://tender.test',
    );
    sessions.mutate = async (_client, identity, mode) => ({
      id: mode === 'rotate-current' ? 'replacement' : identity.id,
      cookies: [],
    });
    const pending = [...rows];
    const client = {
      async query(sql) {
        if (sql.startsWith('UPDATE auth_session SET ip_address')) return { rows: [] };
        if (sql.includes('auth_logout_binding'))
          assert.fail('invalid replacement acquired logout authority');
        return { rows: [pending.shift()].filter(Boolean) };
      },
    };
    await assert.rejects(
      sessions.rotateAfterPasswordChange(
        client,
        { id: 'old', userId: 'owner' },
        new Headers(),
        new Date().toISOString(),
        '192.0.2.1',
        'test',
      ),
      /Session rotation failed/,
    );
  });
}
