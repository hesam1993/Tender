import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sessionInventoryQuerySchema,
  sessionInventorySchema,
  sessionRevocationSchema,
  sessionRevocationResultSchema,
} from '@tender/contracts';
test('session settings contracts reject owner selectors, invalid targets and secret-bearing replies', () => {
  assert.deepEqual(
    sessionInventoryQuerySchema.parse({ expectedSessionId: 'current', after: 'cursor' }),
    { expectedSessionId: 'current', after: 'cursor' },
  );
  for (const input of [
    {},
    { expectedSessionId: 'current', userId: 'other' },
    { expectedSessionId: '', after: 'cursor' },
    { expectedSessionId: 'current', after: ['a', 'b'] },
  ])
    assert.equal(sessionInventoryQuerySchema.safeParse(input).success, false);
  for (const input of [
    { mode: 'all', expectedSessionId: 'current' },
    { mode: 'one', expectedSessionId: 'current' },
    { mode: 'one', expectedSessionId: 'current', sessionId: 'target', installationId: 'other' },
    { mode: 'others', expectedSessionId: 'current', sessionId: 'target' },
  ])
    assert.equal(sessionRevocationSchema.safeParse(input).success, false);
  assert.equal(
    sessionRevocationSchema.safeParse({ mode: 'others', expectedSessionId: 'current' }).success,
    true,
  );
  assert.equal(
    sessionRevocationResultSchema.safeParse({ status: 'revoked', token: 'secret' }).success,
    false,
  );
});
test('inventory contract rejects a missing or misidentified current session and duplicated other sessions', () => {
  const entry = {
    id: 'current',
    current: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    lastActiveAt: '2026-01-01T00:00:00.000Z',
    expiresAt: '2026-01-31T00:00:00.000Z',
    device: 'unknown',
    browser: 'unknown',
  };
  const valid = {
    actor: { userId: 'owner', sessionId: 'current' },
    current: entry,
    sessions: [],
    nextCursor: null,
  };
  assert.equal(sessionInventorySchema.safeParse(valid).success, true);
  for (const value of [
    { ...valid, current: { ...entry, current: false } },
    { ...valid, current: { ...entry, id: 'other' } },
    { ...valid, sessions: [entry] },
    {
      ...valid,
      sessions: [
        { ...entry, id: 'other', current: false },
        { ...entry, id: 'other', current: false },
      ],
    },
    { ...valid, nextCursor: 'not-a-returned-session' },
    { ...valid, current: { ...entry, token: 'secret' } },
  ])
    assert.equal(sessionInventorySchema.safeParse(value).success, false);
});
