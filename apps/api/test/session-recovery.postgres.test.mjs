import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createDatabase } from '@tender/database';
import { migrateTestSchema } from '../../../scripts/test-migrations.mjs';
import { createApplication } from '../dist/application.js';
import { runSessionCleanup } from '../../worker/dist/session-cleanup.js';

test(
  'actual session recovery and cleanup never replace the authorization/renewal contract',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const schema = `recovery_${randomUUID().replaceAll('-', '')}`;
    const admin = createDatabase(process.env.TEST_DATABASE_URL);
    await admin.pool.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL);
    url.searchParams.set('options', `-csearch_path=${schema}`);
    url.searchParams.set('application_name', schema);
    const db = createDatabase(url.toString());
    const query = (sql, args) => db.pool.query(sql, args);
    const keys = [
      'DATABASE_URL',
      'BETTER_AUTH_SECRET',
      'PUBLIC_APP_ORIGIN',
      'NODE_ENV',
      'TRUSTED_PROXY_IPS',
    ];
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    const origin = 'https://tender.test';
    Object.assign(process.env, {
      DATABASE_URL: url.toString(),
      BETTER_AUTH_SECRET: 'session-recovery-test-secret-with-at-least-thirty-two-characters',
      PUBLIC_APP_ORIGIN: origin,
      NODE_ENV: 'test',
      TRUSTED_PROXY_IPS: '',
    });
    let app, base;
    const post = (path, body, cookie = '') =>
      fetch(`${base}/api/v1/auth/${path}`, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify(body),
      });
    const current = (cookie) =>
      fetch(`${base}/api/v1/auth/current-session`, { headers: { Cookie: cookie } });
    const cookieOf = (response) =>
      response.headers
        .getSetCookie()
        .map((value) => value.split(';')[0])
        .join('; ');
    const log = () => {};
    const resetRun = () => query('TRUNCATE auth_session_cleanup_run');
    const login = async () => {
      const res = await post('sign-in', { email: 'recovery@example.test', password: 'Abcdef1!' });
      assert.equal(res.status, 200);
      const cookie = cookieOf(res);
      const data = await (await current(cookie)).json();
      return { cookie, data };
    };
    try {
      await migrateTestSchema(db, schema);
      app = await createApplication({ logger: false });
      await app.listen(0, '127.0.0.1');
      base = await app.getUrl();
      assert.equal(
        (await post('sign-up', { email: 'recovery@example.test', password: 'Abcdef1!' })).status,
        202,
      );
      await query('UPDATE auth_user SET email_verified=true');
      await t.test(
        'a real daily qualifying renewal wins before cleanup and old creation age is irrelevant',
        async () => {
          await resetRun();
          const { cookie, data } = await login();
          await query(
            "UPDATE auth_session SET created_at=clock_timestamp()-interval '400 days',updated_at=clock_timestamp()-interval '25 hours',expires_at=clock_timestamp()+interval '29 days'-interval '1 hour' WHERE id=$1",
            [data.session.id],
          );
          const passive = await current(cookie);
          assert.equal(passive.status, 200);
          const before = (await query('SELECT * FROM auth_session WHERE id=$1', [data.session.id]))
            .rows[0];
          assert.equal((await post('session-activity', {}, cookie)).status, 200);
          await runSessionCleanup(db, { log });
          const after = (await query('SELECT * FROM auth_session WHERE id=$1', [data.session.id]))
            .rows[0];
          assert.ok(after.expires_at > before.expires_at);
          assert.equal((await current(cookie)).status, 200);
          const stable = after.updated_at;
          await current(cookie);
          await runSessionCleanup(db, { log });
          assert.equal(
            (
              await query('SELECT updated_at FROM auth_session WHERE id=$1', [data.session.id])
            ).rows[0].updated_at.getTime(),
            stable.getTime(),
          );
        },
      );
      await t.test(
        'expired and revoked rows are unauthorized before cleanup and stay unauthorized after physical removal',
        async () => {
          const credentials = (await query('SELECT * FROM auth_account')).rows;
          for (const mode of ['expired', 'revoked']) {
            await resetRun();
            const { cookie, data } = await login();
            await query(
              mode === 'expired'
                ? "UPDATE auth_session SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1"
                : 'UPDATE auth_session SET revoked_at=clock_timestamp() WHERE id=$1',
              [data.session.id],
            );
            assert.equal((await current(cookie)).status, 401);
            await runSessionCleanup(db, { log });
            assert.equal(
              (await query('SELECT * FROM auth_session WHERE id=$1', [data.session.id])).rowCount,
              0,
            );
            assert.equal((await current(cookie)).status, 401);
            assert.equal((await post('session-activity', {}, cookie)).status, 401);
          }
          assert.deepEqual((await query('SELECT * FROM auth_account')).rows, credentials);
        },
      );
      await t.test(
        'cleanup that wins while qualifying activity waits cannot revive the missing session',
        async () => {
          await resetRun();
          const { cookie, data } = await login();
          await query(
            "UPDATE auth_session SET expires_at=clock_timestamp()+interval '1 second',updated_at=clock_timestamp()-interval '30 days' WHERE id=$1",
            [data.session.id],
          );
          const blocker = await db.pool.connect();
          let activity;
          try {
            await blocker.query('BEGIN');
            await blocker.query('SELECT id FROM auth_user WHERE id=$1 FOR UPDATE', [data.user.id]);
            activity = post('session-activity', {}, cookie);
            const deadline = Date.now() + 5000;
            let waiting = false;
            while (Date.now() < deadline) {
              waiting = !!(
                await query(
                  "SELECT 1 FROM pg_stat_activity WHERE query LIKE 'SELECT id,email,email_verified,status FROM auth_user%' AND wait_event_type='Lock' AND application_name=$1",
                  [schema],
                )
              ).rowCount;
              if (waiting) break;
              await delay(20);
            }
            assert.equal(waiting, true);
            await query('SELECT pg_sleep(1.1)');
            await runSessionCleanup(db, { log });
            await blocker.query('COMMIT');
            const result = await activity;
            assert.equal(result.status, 401);
            assert.equal(result.headers.get('set-cookie'), null);
          } finally {
            await blocker.query('ROLLBACK');
            blocker.release();
            if (activity) await activity;
          }
          assert.equal(
            (await query('SELECT * FROM auth_session WHERE id=$1', [data.session.id])).rowCount,
            0,
          );
        },
      );
      await t.test(
        'retained installation proof finishes an offline logout after cleanup deleted its origin',
        async () => {
          await resetRun();
          const { cookie, data } = await login();
          const setup = await post('sign-out-context', {}, cookie);
          assert.equal(setup.status, 200);
          const context = await setup.json();
          const proof = cookieOf(setup);
          await query('UPDATE auth_session SET revoked_at=clock_timestamp() WHERE id=$1', [
            data.session.id,
          ]);
          await runSessionCleanup(db, { log });
          assert.equal(
            (
              await query('SELECT * FROM auth_logout_binding WHERE session_id=$1', [
                data.session.id,
              ])
            ).rowCount,
            1,
          );
          const response = await post(
            'sign-out',
            { ...context, version: 1, operationId: randomUUID() },
            proof,
          );
          assert.equal(response.status, 200);
          assert.equal(response.headers.get('set-cookie'), null);
        },
      );
    } finally {
      if (app) await app.close();
      await db.close();
      await admin.pool.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.close();
      for (const key of keys) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      }
    }
  },
);
