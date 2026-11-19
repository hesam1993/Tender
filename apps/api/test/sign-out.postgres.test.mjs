import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createDatabase } from '@tender/database';
import { migrateTestSchema } from '../../../scripts/test-migrations.mjs';
import { createApplication } from '../dist/application.js';

test(
  'origin-bound current-device logout, signed installation proof and atomic revocation',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const schema = `logout_${randomUUID().replaceAll('-', '')}`;
    const admin = createDatabase(process.env.TEST_DATABASE_URL);
    await admin.pool.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL);
    url.searchParams.set('options', `-csearch_path=${schema}`);
    const database = createDatabase(url.toString());
    const query = (sql, args) => database.pool.query(sql, args);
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
      BETTER_AUTH_SECRET: 'logout-test-secret-with-more-than-thirty-two-characters',
      PUBLIC_APP_ORIGIN: origin,
      NODE_ENV: 'test',
      TRUSTED_PROXY_IPS: '',
    });
    const apps = [],
      bases = [];
    const merge = (...sources) => {
      const values = new Map();
      for (const source of sources)
        for (const entry of typeof source === 'string'
          ? source.split('; ')
          : source.headers.getSetCookie().map((value) => value.split(';')[0])) {
          if (entry) {
            const split = entry.indexOf('=');
            values.set(entry.slice(0, split), entry.slice(split + 1));
          }
        }
      return [...values].map(([key, value]) => `${key}=${value}`).join('; ');
    };
    const post = (path, body = {}, cookie = '', instance = 0, originHeader = origin) =>
      fetch(`${bases[instance]}/api/v1/auth/${path}`, {
        method: 'POST',
        headers: { Origin: originHeader, 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify(body),
      });
    const current = (cookie) =>
      fetch(`${bases[0]}/api/v1/auth/current-session`, { headers: { Cookie: cookie } });
    const signin = async (email, cookie = '') => {
      const response = await post('sign-in', { email, password: 'Abcdef1!' }, cookie);
      assert.equal(response.status, 200);
      return merge(cookie, response);
    };
    async function setup(cookie) {
      const response = await post('sign-out-context', {}, cookie);
      assert.equal(response.status, 200);
      return { cookie: merge(cookie, response), context: await response.json(), response };
    }
    const intent = (context) => ({ ...context, version: 1, operationId: randomUUID() });
    try {
      await migrateTestSchema(database, schema);
      for (let i = 0; i < 2; i++) {
        const app = await createApplication({ logger: false });
        await app.listen(0, '127.0.0.1');
        apps.push(app);
        bases.push(await app.getUrl());
      }
      for (const email of ['actor@example.test', 'other@example.test']) {
        assert.equal((await post('sign-up', { email, password: 'Abcdef1!' })).status, 202);
        await query('UPDATE auth_user SET email_verified=true WHERE email=$1', [email]);
      }
      let actor = await setup(await signin('actor@example.test'));
      const otherDevice = await signin('actor@example.test');
      let other = await signin('other@example.test');
      await t.test(
        'setup supplies only public IDs, signs a secure revocation cookie and never renews authentication',
        async () => {
          assert.deepEqual(Object.keys(actor.context).sort(), [
            'installationId',
            'sessionId',
            'userId',
          ]);
          const cookies = actor.response.headers.getSetCookie();
          assert.equal(cookies.length, 1);
          assert.match(cookies[0], /^__Secure-tender.logout-installation=/);
          assert.match(cookies[0], /HttpOnly/i);
          assert.match(cookies[0], /Secure/i);
          assert.match(cookies[0], /SameSite=Lax/i);
          assert.match(cookies[0], /Path=\/api\/v1\/auth/i);
          const proofOnly = actor.cookie
            .split('; ')
            .filter((c) => c.startsWith('__Secure-tender.logout-installation='))
            .join('; ');
          assert.equal((await current(proofOnly)).status, 401);
          const before = (
            await query('SELECT updated_at,expires_at FROM auth_session WHERE id=$1', [
              actor.context.sessionId,
            ])
          ).rows;
          await setup(actor.cookie);
          assert.deepEqual(
            (
              await query('SELECT updated_at,expires_at FROM auth_session WHERE id=$1', [
                actor.context.sessionId,
              ])
            ).rows,
            before,
          );
        },
      );
      await t.test(
        'online logout revokes only its origin, expires exact library cookies, and preserves other sessions',
        async () => {
          const target = intent(actor.context);
          const response = await post('sign-out', target, actor.cookie);
          assert.equal(response.status, 200);
          assert.deepEqual(await response.json(), { ...target, status: 'signed-out' });
          assert.ok(
            response.headers
              .getSetCookie()
              .some((c) => c.includes('session_token=') && /Max-Age=0/i.test(c)),
          );
          assert.equal(response.headers.get('cache-control'), 'no-store');
          assert.equal((await current(actor.cookie)).status, 401);
          assert.equal((await current(otherDevice)).status, 200);
          assert.equal((await current(other)).status, 200);
          const stamp = (
            await query('SELECT revoked_at FROM auth_session WHERE id=$1', [target.sessionId])
          ).rows[0].revoked_at;
          const repeats = await Promise.all(
            Array.from({ length: 5 }, (_, i) => post('sign-out', target, actor.cookie, i % 2)),
          );
          assert.ok(repeats.every((r) => r.status === 200));
          assert.equal(
            (
              await query('SELECT revoked_at FROM auth_session WHERE id=$1', [target.sessionId])
            ).rows[0].revoked_at.getTime(),
            stamp.getTime(),
          );
        },
      );
      await t.test(
        'an old offline intent revokes A after a switch to B without expiring B cookies or changing identity',
        async () => {
          actor = await setup(await signin('actor@example.test'));
          const switched = await signin('other@example.test', actor.cookie);
          const response = await post('sign-out', intent(actor.context), switched, 1);
          assert.equal(response.status, 200);
          assert.equal(response.headers.get('set-cookie'), null);
          assert.equal((await current(actor.cookie)).status, 401);
          const b = await current(switched);
          assert.equal(b.status, 200);
          assert.equal((await b.json()).user.email, 'other@example.test');
          other = switched;
        },
      );
      await t.test(
        'public IDs, unrelated installations, tampered signatures and cross-origin requests cannot revoke a target',
        async () => {
          const target = await setup(await signin('actor@example.test'));
          const body = intent(target.context);
          const unrelated = await setup(otherDevice);
          for (const cookie of [
            '',
            other,
            unrelated.cookie,
            target.cookie
              .replace(/logout-installation=./, 'logout-installation=X')
              .split('; ')
              .filter((c) => !c.includes('session_token='))
              .join('; '),
          ]) {
            assert.equal((await post('sign-out', body, cookie)).status, 401);
          }
          assert.equal(
            (await post('sign-out', body, target.cookie, 0, 'https://evil.test')).status,
            403,
          );
          assert.equal(
            (await post('sign-out', { ...body, userId: 'unrelated' }, target.cookie)).status,
            401,
          );
          assert.equal(
            (await post('sign-out', { ...body, token: 'not accepted' }, target.cookie)).status,
            400,
          );
          assert.equal((await post('internal-logout-cookies', { create: true })).status, 404);
          assert.equal((await current(target.cookie)).status, 200);
        },
      );
      await t.test(
        'expiry, restrictions and removal do not prevent authorized idempotent completion',
        async () => {
          for (const mode of ['expired', 'suspended', 'deleted']) {
            const target = await setup(await signin('actor@example.test'));
            const body = intent(target.context);
            if (mode === 'expired')
              await query(
                "UPDATE auth_session SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
                [body.sessionId],
              );
            if (mode === 'suspended')
              await query("UPDATE auth_user SET status='suspended' WHERE id=$1", [body.userId]);
            if (mode === 'deleted')
              await query('DELETE FROM auth_session WHERE id=$1', [body.sessionId]);
            const proofOnly = target.cookie
              .split('; ')
              .filter((c) => c.startsWith('__Secure-tender.logout-installation='))
              .join('; ');
            assert.equal((await post('sign-out', body, proofOnly)).status, 200);
            assert.equal((await current(target.cookie)).status, 401);
            await query("UPDATE auth_user SET status='active' WHERE id=$1", [body.userId]);
          }
        },
      );
      await t.test(
        'a revocation write failure returns no cookie expiry and keeps the same operation retryable',
        async () => {
          const target = await setup(await signin('actor@example.test'));
          const body = intent(target.context);
          await query(`CREATE FUNCTION fail_logout() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic logout failure'; END $$;
        CREATE TRIGGER fail_logout BEFORE UPDATE ON auth_session FOR EACH ROW EXECUTE FUNCTION fail_logout()`);
          const previousError = console.error;
          console.error = () => {};
          let failed;
          try {
            failed = await post('sign-out', body, target.cookie);
          } finally {
            console.error = previousError;
            await query('DROP TRIGGER fail_logout ON auth_session');
          }
          assert.equal(failed.status, 503);
          assert.equal(failed.headers.get('set-cookie'), null);
          assert.equal((await current(target.cookie)).status, 200);
          assert.equal((await post('sign-out', body, target.cookie)).status, 200);
          assert.equal((await current(target.cookie)).status, 401);
        },
      );
      await t.test(
        'bootstrap is available to legacy sessions and rejected unauthenticated setup creates no binding',
        async () => {
          const before = (await query('SELECT * FROM auth_logout_binding')).rowCount;
          assert.equal((await post('sign-out-context')).status, 401);
          assert.equal((await query('SELECT * FROM auth_logout_binding')).rowCount, before);
          const legacy = await signin('other@example.test');
          const prepared = await setup(legacy);
          assert.equal((await current(legacy)).status, 200);
          assert.equal((await post('sign-out', intent(prepared.context), legacy)).status, 200);
        },
      );
    } finally {
      for (const app of apps) await app.close();
      await database.close();
      await admin.pool.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.close();
      for (const key of keys) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      }
    }
  },
);
