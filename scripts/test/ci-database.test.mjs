import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { createDatabase } from '../../packages/database/dist/index.js';
import { checkTestDatabase } from '../check-test-database.mjs';

test('database preflight rejects missing configuration and non-PostgreSQL URLs', async () => {
  await assert.rejects(checkTestDatabase(undefined), /must name a dedicated test database/);
  for (const url of [
    'invalid',
    'https://localhost/test',
    'postgresql://localhost/',
    'postgresql://localhost',
  ])
    await assert.rejects(checkTestDatabase(url), /must be a PostgreSQL URL/);
});

test('database preflight CLI fails instead of permitting database test skips', () => {
  const result = spawnSync(process.execPath, ['scripts/check-test-database.mjs'], {
    env: { ...process.env, TEST_DATABASE_URL: '' },
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /TEST_DATABASE_URL/);
});

test('CI browser discovery fails when real-API suites would be skipped', () => {
  const result = spawnSync(
    'pnpm',
    ['--filter', '@tender/web', 'exec', 'playwright', 'test', '--list'],
    {
      env: { ...process.env, CI: 'true', TEST_DATABASE_URL: '' },
      encoding: 'utf8',
    },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /CI browser tests require TEST_DATABASE_URL/);
});

test(
  'database preflight verifies a real database and leaves no probe schemas',
  {
    skip: !process.env.TEST_DATABASE_URL,
  },
  async () => {
    const database = createDatabase(process.env.TEST_DATABASE_URL);
    try {
      const probes = () =>
        database.pool.query(
          "SELECT nspname FROM pg_namespace WHERE nspname LIKE 'ci_probe_%' ORDER BY nspname",
        );
      const before = (await probes()).rows;
      await checkTestDatabase(process.env.TEST_DATABASE_URL);
      assert.deepEqual((await probes()).rows, before);
      const invalid = new URL(process.env.TEST_DATABASE_URL);
      invalid.password = 'invalid-ci-probe-password';
      await assert.rejects(checkTestDatabase(invalid.toString()), (error) => {
        assert.match(error.message, /must be reachable/);
        assert.ok(!error.message.includes(invalid.password));
        return true;
      });
    } finally {
      await database.close();
    }
  },
);
