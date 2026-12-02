import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createDatabase } from '@tender/database';
import { migrateTestSchema } from '../../../scripts/test-migrations.mjs';
import { createApplication } from '../dist/application.js';

test(
  'AUTH-10 owned session inventory and revocation over actual HTTP/PostgreSQL',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const schema = `manage_${randomUUID().replaceAll('-', '')}`;
    const admin = createDatabase(process.env.TEST_DATABASE_URL);
    await admin.pool.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL);
    url.searchParams.set('options', `-csearch_path=${schema}`);
    const db = createDatabase(url.toString());
    const q = (sql, args) => db.pool.query(sql, args);
    const keys = [
      'DATABASE_URL',
      'BETTER_AUTH_SECRET',
      'PUBLIC_APP_ORIGIN',
      'NODE_ENV',
      'TRUSTED_PROXY_IPS',
    ];
    const prior = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    const origin = 'https://tender.test';
    Object.assign(process.env, {
      DATABASE_URL: url.toString(),
      BETTER_AUTH_SECRET: 'session-management-test-secret-over-thirty-two-characters',
      PUBLIC_APP_ORIGIN: origin,
      NODE_ENV: 'test',
      TRUSTED_PROXY_IPS: '',
    });
    const apps = [],
      bases = [];
    const cookie = (r) =>
      r.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ');
    const post = (path, body, c = '', instance = 0, headers = {}) =>
      fetch(`${bases[instance]}/api/v1/auth/${path}`, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: c, ...headers },
        body: JSON.stringify(body),
      });
    const access = (c, instance = 0) =>
      fetch(`${bases[instance]}/api/v1/auth/current-session`, { headers: { Cookie: c } });
    const login = async (email, agent = 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0') => {
      const r = await post('sign-in', { email, password: 'Abcdef1!' }, '', 0, {
        'User-Agent': agent,
      });
      assert.equal(r.status, 200);
      const c = cookie(r);
      return { cookie: c, ...(await (await access(c)).json()) };
    };
    async function actor() {
      await q('TRUNCATE auth_signin_attempt,auth_signin_cooldown,auth_email_request');
      const email = `manage-${randomUUID()}@example.test`;
      assert.equal((await post('sign-up', { email, password: 'Abcdef1!' })).status, 202);
      const job = (await q('SELECT url FROM auth_mail_outbox WHERE recipient=$1', [email])).rows[0];
      assert.equal(
        (await post('verify-email', { token: new URL(job.url).hash.slice(1) })).status,
        202,
      );
      return { email, ...(await login(email)) };
    }
    const list = (a, after, extras = {}) =>
      fetch(
        `${bases[0]}/api/v1/auth/sessions?` +
          new URLSearchParams({
            expectedSessionId: a.session.id,
            ...(after ? { after } : {}),
            ...extras,
          }),
        { headers: { Cookie: a.cookie } },
      );
    const revoke = (a, target) =>
      post('session-revocations', { expectedSessionId: a.session.id, ...target }, a.cookie);
    try {
      await migrateTestSchema(db, schema);
      for (let i = 0; i < 2; i++) {
        const app = await createApplication({ logger: false });
        await app.listen(0, '127.0.0.1');
        apps.push(app);
        bases.push(await app.getUrl());
      }
      await t.test(
        'lists only active own sessions with current marker and safe available device/activity metadata',
        async () => {
          const a = await actor(),
            other = await login(a.email),
            b = await actor();
          const r = await list(a);
          assert.equal(r.status, 200);
          assert.equal(r.headers.get('cache-control'), 'no-store');
          const data = await r.json();
          assert.deepEqual(data.actor, { userId: a.user.id, sessionId: a.session.id });
          assert.equal(data.current.id, a.session.id);
          assert.equal(data.current.current, true);
          assert.deepEqual(
            data.sessions.map((s) => s.id),
            [other.session.id],
          );
          assert.equal(data.sessions[0].device, 'windows');
          assert.equal(data.sessions[0].browser, 'chrome');
          assert.equal(data.nextCursor, null);
          assert.ok(Date.parse(data.current.lastActiveAt));
          assert.equal(JSON.stringify(data).includes(b.session.id), false);
          assert.deepEqual(Object.keys(data.current).sort(), [
            'browser',
            'createdAt',
            'current',
            'device',
            'expiresAt',
            'id',
            'lastActiveAt',
          ]);
        },
      );
      await t.test(
        'revokes one or all other own sessions immediately on both replicas, without affecting another account',
        async () => {
          const a = await actor(),
            one = await login(a.email),
            two = await login(a.email),
            b = await actor();
          const first = await revoke(a, { mode: 'one', sessionId: one.session.id });
          assert.equal(first.status, 200);
          assert.equal((await first.json()).status, 'revoked');
          for (let i = 0; i < 2; i++) {
            assert.equal((await access(one.cookie, i)).status, 401);
            assert.equal((await access(two.cookie, i)).status, 200);
            assert.equal((await access(a.cookie, i)).status, 200);
            assert.equal((await access(b.cookie, i)).status, 200);
          }
          assert.equal((await revoke(a, { mode: 'one', sessionId: one.session.id })).status, 200);
          assert.equal((await revoke(a, { mode: 'one', sessionId: b.session.id })).status, 200);
          assert.equal((await access(b.cookie)).status, 200);
          const all = await revoke(a, { mode: 'others' });
          assert.equal(all.status, 200);
          assert.equal(all.headers.get('set-cookie'), null);
          assert.equal((await access(two.cookie, 1)).status, 401);
          assert.equal((await access(a.cookie)).status, 200);
          assert.equal((await access(b.cookie)).status, 200);
          const self = await revoke(a, { mode: 'one', sessionId: a.session.id });
          assert.deepEqual(await self.json(), { status: 'use-sign-out' });
          assert.equal((await access(a.cookie)).status, 200);
        },
      );
      await t.test(
        'pages more than twenty sessions without a count cap or cross-account leakage and excludes expired/revoked rows',
        async () => {
          const a = await actor();
          // Fixtures model many already-created sessions without exhausting sign-in admission.
          for (let i = 0; i < 45; i++)
            await q(
              `INSERT INTO auth_session(id,token,user_id,expires_at,created_at,updated_at,user_agent) VALUES($1,$2,$3,clock_timestamp()+interval '10 days',clock_timestamp(),clock_timestamp(),$4)`,
              [randomUUID(), randomUUID(), a.user.id, 'untrusted <script>device()</script>'],
            );
          await q(
            `INSERT INTO auth_session(id,token,user_id,expires_at,revoked_at,created_at,updated_at) VALUES($1,$2,$3,clock_timestamp()-interval '1 day',NULL,clock_timestamp(),clock_timestamp()),($4,$5,$3,clock_timestamp()+interval '1 day',clock_timestamp(),clock_timestamp(),clock_timestamp())`,
            [randomUUID(), randomUUID(), a.user.id, randomUUID(), randomUUID()],
          );
          let after;
          const found = [];
          for (let i = 0; i < 3; i++) {
            const r = await list(a, after);
            assert.equal(r.status, 200);
            const data = await r.json();
            assert.equal(data.current.id, a.session.id);
            assert.equal(data.sessions.length, i < 2 ? 20 : 5);
            assert.ok(
              data.sessions.every(
                (s) => !s.current && s.browser === 'unknown' && s.device === 'unknown',
              ),
            );
            found.push(...data.sessions.map((s) => s.id));
            after = data.nextCursor;
          }
          assert.equal(after, null);
          assert.equal(new Set(found).size, 45);
          assert.deepEqual(found, [...found].sort());
          await q('DELETE FROM auth_session WHERE id=$1', [found[19]]);
          assert.equal((await (await list(a, found[19])).json()).sessions.length, 20);
          assert.equal((await revoke(a, { mode: 'others' })).status, 200);
          const cleared = await (await list(a)).json();
          assert.deepEqual(cleared.sessions, []);
          assert.equal(cleared.nextCursor, null);
          assert.equal((await access(a.cookie)).status, 200);
        },
      );
      await t.test(
        'requires a live eligible signed actor, strict input, exact Origin/JSON and stale-session guard',
        async () => {
          const a = await actor(),
            b = await actor();
          for (const value of ['', a.cookie + 'tampered']) {
            const r = await fetch(
              `${bases[0]}/api/v1/auth/sessions?expectedSessionId=${a.session.id}`,
              { headers: { Cookie: value } },
            );
            assert.equal(r.status, 401);
          }
          assert.equal((await list(a, undefined, { userId: b.user.id })).status, 400);
          assert.equal((await list({ ...a, session: b.session })).status, 409);
          const stale = await post(
            'session-revocations',
            { mode: 'others', expectedSessionId: a.session.id },
            b.cookie,
          );
          assert.equal(stale.status, 409);
          for (const body of [
            { mode: 'others', expectedSessionId: a.session.id, userId: b.user.id },
            { mode: 'all', expectedSessionId: a.session.id },
            { mode: 'one', expectedSessionId: a.session.id },
            { mode: 'one', expectedSessionId: a.session.id, sessionId: '' },
          ])
            assert.equal((await post('session-revocations', body, a.cookie)).status, 400);
          for (const headers of [
            { Origin: 'https://evil.test' },
            { Origin: 'null' },
            { Origin: '' },
            { 'Content-Type': 'text/plain' },
          ])
            assert.equal(
              (
                await post(
                  'session-revocations',
                  { mode: 'others', expectedSessionId: a.session.id },
                  a.cookie,
                  0,
                  headers,
                )
              ).status,
              403,
            );
          assert.equal((await access(b.cookie)).status, 200);
          for (const status of ['suspended', 'deactivated']) {
            await q('UPDATE auth_user SET status=$1 WHERE id=$2', [status, a.user.id]);
            assert.equal((await list(a)).status, 401);
            assert.equal((await revoke(a, { mode: 'others' })).status, 401);
          }
          await q("UPDATE auth_user SET status='active',email_verified=false WHERE id=$1", [
            a.user.id,
          ]);
          assert.equal((await list(a)).status, 401);
        },
      );
      await t.test(
        'safe repeated revocation survives expired/missing rows and request/commit failures roll back every session',
        async () => {
          const a = await actor(),
            one = await login(a.email),
            two = await login(a.email);
          await q('DELETE FROM auth_session WHERE id=$1', [one.session.id]);
          assert.equal((await revoke(a, { mode: 'one', sessionId: one.session.id })).status, 200);
          const previous = console.error;
          console.error = () => {};
          try {
            for (const fault of ['write', 'noop', 'commit']) {
              await q(
                `CREATE OR REPLACE FUNCTION manage_fault() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${fault === 'noop' ? 'RETURN NULL;' : "RAISE EXCEPTION 'synthetic failure';"} END $$`,
              );
              await q(
                fault === 'commit'
                  ? 'CREATE CONSTRAINT TRIGGER manage_fault AFTER UPDATE ON auth_session DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION manage_fault()'
                  : 'CREATE TRIGGER manage_fault BEFORE UPDATE ON auth_session FOR EACH ROW EXECUTE FUNCTION manage_fault()',
              );
              const r = await revoke(a, { mode: 'others' });
              assert.equal(r.status, 503);
              assert.equal(r.headers.get('set-cookie'), null);
              await q('DROP TRIGGER manage_fault ON auth_session');
              assert.equal((await access(two.cookie, 1)).status, 200);
              assert.equal((await access(a.cookie)).status, 200);
            }
          } finally {
            console.error = previous;
          }
          assert.equal((await revoke(a, { mode: 'others' })).status, 200);
          assert.equal((await access(two.cookie)).status, 401);
          await q('DELETE FROM auth_session WHERE id=$1', [two.session.id]);
          assert.equal((await revoke(a, { mode: 'one', sessionId: two.session.id })).status, 200);
        },
      );
      await t.test(
        'concurrent revocations are idempotent and stale revoked actors cannot perform a later mutation',
        async () => {
          const a = await actor(),
            one = await login(a.email),
            two = await login(a.email);
          const replies = await Promise.all([
            revoke(a, { mode: 'one', sessionId: one.session.id }),
            post(
              'session-revocations',
              { mode: 'one', sessionId: one.session.id, expectedSessionId: a.session.id },
              a.cookie,
              1,
            ),
          ]);
          assert.deepEqual(
            replies.map((r) => r.status),
            [200, 200],
          );
          assert.equal((await access(one.cookie, 1)).status, 401);
          const rotated = await post(
            'password-changes',
            {
              expectedSessionId: a.session.id,
              currentPassword: 'Abcdef1!',
              newPassword: 'Otherpass2!',
              confirmPassword: 'Otherpass2!',
            },
            a.cookie,
          );
          assert.equal(rotated.status, 200);
          assert.equal((await revoke(a, { mode: 'one', sessionId: two.session.id })).status, 401);
          assert.equal((await access(cookie(rotated))).status, 200);
        },
      );
      await t.test(
        'inventory stays owner-scoped with ten thousand unrelated sessions',
        async () => {
          const a = await actor(),
            b = await actor();
          await q(
            `INSERT INTO auth_session(id,token,user_id,expires_at,created_at,updated_at) SELECT 'load-'||$1||'-'||n,'load-token-'||$1||'-'||n,$2,clock_timestamp()+interval '10 days',clock_timestamp(),clock_timestamp() FROM generate_series(1,10000) n`,
            [randomUUID(), b.user.id],
          );
          await q('ANALYZE auth_session');
          const r = await list(a);
          assert.equal(r.status, 200);
          const data = await r.json();
          assert.equal(data.current.id, a.session.id);
          assert.deepEqual(data.sessions, []);
          const explain = (
            await q(
              `EXPLAIN (ANALYZE,FORMAT JSON) SELECT id,created_at,updated_at,expires_at,user_agent FROM auth_session WHERE user_id=$1 AND id<>$2 AND revoked_at IS NULL AND expires_at>clock_timestamp() ORDER BY id LIMIT 21`,
              [a.user.id, a.session.id],
            )
          ).rows[0]['QUERY PLAN'][0];
          t.diagnostic(
            JSON.stringify({ inventoryQueryMs: explain['Execution Time'], plan: explain.Plan }),
          );
        },
      );
    } finally {
      for (const app of apps) await app.close();
      await db.close();
      await admin.pool.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.close();
      for (const key of keys) {
        if (prior[key] === undefined) delete process.env[key];
        else process.env[key] = prior[key];
      }
    }
  },
);
