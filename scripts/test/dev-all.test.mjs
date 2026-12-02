import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';

const manifest = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));

async function runStartup(t, failure = '') {
  const directory = await mkdtemp(join(tmpdir(), 'tender-startup-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const log = join(directory, 'calls.jsonl');
  const executable = join(directory, 'pnpm');
  await writeFile(
    executable,
    `#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
appendFileSync(process.env.STARTUP_LOG, JSON.stringify(args) + '\\n');
if (args[0] === process.env.FAIL_STAGE) process.exit(23);
`,
  );
  await chmod(executable, 0o755);
  const result = spawnSync(manifest.scripts['dev:all'], {
    shell: true,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: directory + delimiter + process.env.PATH,
      STARTUP_LOG: log,
      FAIL_STAGE: failure,
    },
    timeout: 10_000,
  });
  const calls = (await readFile(log, 'utf8')).trim().split('\n').map(JSON.parse);
  return { result, calls };
}

test('one-command startup waits for a healthy database and migrates before app launch', async (t) => {
  const { result, calls } = await runStartup(t);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(
    calls.map(([command]) => command),
    ['install', 'infra:up', 'db:migrate', 'dev'],
  );
  assert.ok(calls[0].includes('--frozen-lockfile'));
  assert.ok(calls[1].includes('--wait'));
  const timeoutIndex = calls[1].indexOf('--wait-timeout');
  assert.ok(timeoutIndex >= 0);
  assert.ok(Number(calls[1][timeoutIndex + 1]) > 0);
});

for (const [failure, permitted] of [
  ['install', ['install']],
  ['infra:up', ['install', 'infra:up']],
  ['db:migrate', ['install', 'infra:up', 'db:migrate']],
]) {
  test(`startup propagates ${failure} failure without running downstream stages`, async (t) => {
    const { result, calls } = await runStartup(t, failure);
    assert.equal(result.status, 23, result.stderr);
    assert.deepEqual(
      calls.map(([command]) => command),
      permitted,
    );
    assert.ok(!calls.some(([command]) => command === 'dev'));
  });
}
