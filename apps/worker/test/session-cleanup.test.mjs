import test from 'node:test';
import assert from 'node:assert/strict';
import { runSessionCleanup, sessionCleanupJobSchema } from '../dist/session-cleanup.js';
test('cleanup validates bounded batch configuration before opening persistence', async () => {
  const database = { pool: { connect: () => assert.fail('Invalid limits must not connect') } };
  for (const options of [
    { batchSize: 0 },
    { batchSize: 1001 },
    { batchSize: 1.5 },
    { maxBatches: 0 },
    { maxBatches: 1001 },
  ])
    await assert.rejects(runSessionCleanup(database, options), /Invalid cleanup batch/);
});
test('queued cleanup accepts supported v1 only and never accepts a session selector or credential', () => {
  assert.deepEqual(sessionCleanupJobSchema.parse({ version: 1 }), { version: 1 });
  for (const input of [
    { version: 2 },
    { version: 1, userId: 'another' },
    { version: 1, token: 'credential' },
    {},
  ])
    assert.equal(sessionCleanupJobSchema.safeParse(input).success, false);
});

test('connection failures are redacted before queue failure output and still produce safe diagnostics', async () => {
  const events = [];
  const database = {
    pool: {
      connect: async () => {
        throw new Error('synthetic secret connection details');
      },
    },
  };
  await assert.rejects(
    runSessionCleanup(database, { log: (event) => events.push(event) }),
    (error) => error.message === 'Session cleanup failed; retry required',
  );
  assert.equal(events[0].event, 'session-cleanup-failed');
  assert.equal(JSON.stringify(events).includes('secret'), false);
});
