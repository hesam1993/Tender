import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createDatabase } from '@tender/database';
import { allowedReturnTarget } from '@tender/contracts';
import { migrateTestSchema } from '../../../scripts/test-migrations.mjs';
import { createApplication } from '../dist/application.js';
import { SessionService, SessionUnauthorized } from '../dist/auth/session.service.js';

test(
  'real sign-in, shared limits and immediate session authorization',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const schema = `signin_${randomUUID().replaceAll('-', '')}`;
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
    const secret = 'signin-test-secret-with-at-least-thirty-two-characters';
    const origin = 'https://tender.test';
    Object.assign(process.env, {
      DATABASE_URL: url.toString(),
      BETTER_AUTH_SECRET: secret,
      PUBLIC_APP_ORIGIN: origin,
      NODE_ENV: 'test',
      TRUSTED_PROXY_IPS: '',
    });
    const apps = [];
    const bases = [];
    const sessions = new SessionService(database, secret, origin);
    const cookieOf = (res) =>
      res.headers
        .getSetCookie()
        .map((value) => value.split(';')[0])
        .join('; ');
    const headers = (cookie) => new Headers({ cookie });
    const post = (path, body, instance = 0, extra = {}) =>
      fetch(`${bases[instance]}/api/v1/auth/${path}`, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json', ...extra },
        body: JSON.stringify(body),
      });
    const signin = (email, password = 'Abcdef1!', instance = 0, extra = {}) =>
      post('sign-in', { email, password }, instance, extra);
    const current = (cookie, instance = 0) =>
      fetch(`${bases[instance]}/api/v1/auth/current-session`, { headers: { Cookie: cookie } });
    const resetLimits = () => query('TRUNCATE auth_signin_attempt,auth_signin_cooldown');
    async function signup(email, verified = true) {
      assert.equal((await post('sign-up', { email, password: 'Abcdef1!' })).status, 202);
      if (verified) await query('UPDATE auth_user SET email_verified=true WHERE email=$1', [email]);
      return (await query('SELECT id FROM auth_user WHERE email=$1', [email])).rows[0].id;
    }
    try {
      await migrateTestSchema(database, schema);
      for (let i = 0; i < 2; i++) {
        const app = await createApplication({ logger: false });
        await app.listen(0, '127.0.0.1');
        apps.push(app);
        bases.push(await app.getUrl());
      }
      const actor = await signup('actor@example.test');
      const other = await signup('other@example.test');
      await signup('pending@example.test', false);
      let cookie, secondCookie;
      await t.test(
        'verified credentials issue persistent secure cookies and expose only the authenticated account',
        async () => {
          const response = await signin(' ACTOR@EXAMPLE.TEST ');
          assert.equal(response.status, 200);
          assert.deepEqual(await response.json(), { status: 'signed-in', destination: '/account' });
          const cookies = response.headers.getSetCookie();
          assert.ok(
            cookies.some(
              (c) =>
                /HttpOnly/i.test(c) &&
                /Secure/i.test(c) &&
                /SameSite=Lax/i.test(c) &&
                /Max-Age=2592000/i.test(c),
            ),
          );
          assert.ok(cookies.every((c) => !c.includes('Domain=')));
          cookie = cookieOf(response);
          const lookup = await current(cookie, 1);
          assert.equal(lookup.status, 200);
          assert.equal(lookup.headers.get('cache-control'), 'no-store');
          const result = await lookup.json();
          assert.equal(result.user.id, actor);
          assert.equal(result.user.emailVerified, true);
          assert.deepEqual(result.start, {
            destination: '/account',
            onboardingAvailable: false,
            discoveryAvailable: false,
          });
          assert.equal('token' in result.session, false);
          assert.equal('password' in result.user, false);
          const duration =
            Date.parse(result.session.expiresAt) - Date.parse(result.session.renewedAt);
          assert.ok(Math.abs(duration - 30 * 86400000) < 2000);
          secondCookie = cookieOf(await signin('actor@example.test', undefined, 1));
          assert.notEqual(secondCookie, cookie);
          assert.equal((await current(cookie)).status, 200);
        },
      );
      await t.test(
        'wrong and unknown credentials stay generic; unverified proof creates no session or extra mail',
        async () => {
          await resetLimits();
          const known = await signin('actor@example.test', 'wrong');
          const unknown = await signin('missing@example.test', 'wrong');
          assert.equal(known.status, 401);
          assert.equal(unknown.status, 401);
          assert.deepEqual(await known.json(), await unknown.json());
          const before = (await query('SELECT * FROM auth_mail_outbox')).rowCount;
          const pending = await signin('pending@example.test');
          assert.equal(pending.status, 200);
          assert.deepEqual(await pending.json(), {
            status: 'verification-required',
            destination: '/verification-request',
          });
          assert.equal(pending.headers.get('set-cookie'), null);
          assert.equal(
            (
              await query(
                'SELECT * FROM auth_session WHERE user_id=(SELECT id FROM auth_user WHERE email=$1)',
                ['pending@example.test'],
              )
            ).rowCount,
            0,
          );
          assert.equal((await query('SELECT * FROM auth_mail_outbox')).rowCount, before);
          assert.equal((await current(cookie)).status, 200);
        },
      );
      await t.test(
        'five failures serialize across instances; rejected cooldown attempts cannot extend the deadline',
        async () => {
          await resetLimits();
          for (const email of ['actor@example.test', 'missing@example.test']) {
            const responses = await Promise.all(
              Array.from({ length: 7 }, (_, i) =>
                signin(i % 2 ? email.toUpperCase() : email, 'bad', i % 2),
              ),
            );
            assert.equal(responses.filter((r) => r.status === 401).length, 4);
            assert.equal(responses.filter((r) => r.status === 429).length, 3);
            const deadline = (
              await query('SELECT "until" FROM auth_signin_cooldown WHERE email=$1', [email])
            ).rows[0].until;
            const blocked = await signin(email);
            assert.equal(blocked.status, 429);
            assert.ok(Number(blocked.headers.get('retry-after')) > 890);
            assert.equal(
              (
                await query('SELECT "until" FROM auth_signin_cooldown WHERE email=$1', [email])
              ).rows[0].until.getTime(),
              deadline.getTime(),
            );
          }
          await query(
            "UPDATE auth_signin_attempt SET created_at=clock_timestamp()-interval '16 minutes' WHERE scope LIKE 'failure:%'",
          );
          await query(
            'UPDATE auth_signin_cooldown SET "until"=clock_timestamp()-interval \'1 second\'',
          );
          assert.equal((await signin('actor@example.test')).status, 200);
        },
      );
      await t.test(
        'rolling failures age out but successful proof does not reset the approved window',
        async () => {
          await resetLimits();
          for (let i = 0; i < 4; i++)
            assert.equal((await signin('actor@example.test', 'bad')).status, 401);
          assert.equal((await signin('actor@example.test')).status, 200);
          assert.equal((await signin('actor@example.test', 'bad')).status, 429);
          await query(
            "UPDATE auth_signin_attempt SET created_at=clock_timestamp()-interval '16 minutes' WHERE scope LIKE 'failure:%'",
          );
          await query(
            'UPDATE auth_signin_cooldown SET "until"=clock_timestamp()-interval \'1 second\'',
          );
          assert.equal((await signin('actor@example.test', 'bad')).status, 401);
          assert.equal((await signin('actor@example.test')).status, 200);
        },
      );
      await t.test(
        '30 total submissions share the IP budget; malformed bodies and successful attempts count',
        async () => {
          await resetLimits();
          assert.equal((await signin('actor@example.test')).status, 200);
          const responses = await Promise.all(
            Array.from({ length: 31 }, (_, i) =>
              post('sign-in', {}, i % 2, { 'X-Forwarded-For': `198.51.100.${i + 1}` }),
            ),
          );
          assert.equal(responses.filter((r) => r.status === 401).length, 29);
          assert.equal(responses.filter((r) => r.status === 429).length, 2);
          assert.equal(
            (await query("SELECT DISTINCT scope FROM auth_signin_attempt WHERE scope LIKE 'ip:%'"))
              .rowCount,
            1,
          );
          const rejected = responses.find((r) => r.status === 429);
          assert.ok(Number(rejected.headers.get('retry-after')) > 0);
          await query(
            "UPDATE auth_signin_attempt SET created_at=clock_timestamp()-interval '61 seconds'",
          );
          assert.equal((await signin('actor@example.test')).status, 200);
        },
      );
      await t.test('only explicitly trusted proxies can supply the client IP', async () => {
        await resetLimits();
        process.env.TRUSTED_PROXY_IPS = '127.0.0.1';
        const proxyApp = await createApplication({ logger: false });
        await proxyApp.listen(0, '127.0.0.1');
        apps.push(proxyApp);
        bases.push(await proxyApp.getUrl());
        assert.equal(
          (await signin('actor@example.test', undefined, 2, { 'X-Forwarded-For': '198.51.100.88' }))
            .status,
          200,
        );
        assert.equal(
          (await query("SELECT * FROM auth_signin_attempt WHERE scope='ip:198.51.100.88'"))
            .rowCount,
          1,
        );
        process.env.TRUSTED_PROXY_IPS = '';
      });
      await t.test(
        'suspended and deactivated accounts cannot establish or retain usable sessions',
        async () => {
          await resetLimits();
          for (const status of ['suspended', 'deactivated']) {
            await query('UPDATE auth_user SET status=$1 WHERE id=$2', [status, actor]);
            const result = await signin('actor@example.test');
            assert.equal(result.status, 401);
            assert.equal(result.headers.get('set-cookie'), null);
            assert.equal((await current(cookie)).status, 401);
          }
          await query("UPDATE auth_user SET status='active' WHERE id=$1", [actor]);
        },
      );
      await t.test(
        'lookup and background validation never renew; qualifying requests renew once daily without an absolute cap',
        async () => {
          await query(
            "UPDATE auth_session SET created_at=clock_timestamp()-interval '400 days',updated_at=clock_timestamp()-interval '25 hours',expires_at=clock_timestamp()+interval '29 days'-interval '1 hour' WHERE user_id=$1",
            [actor],
          );
          const initial = (await current(cookie)).status;
          assert.equal(initial, 200);
          const before = (
            await query('SELECT * FROM auth_session WHERE user_id=$1 ORDER BY id', [actor])
          ).rows;
          await sessions.withCurrent(headers(cookie), false);
          assert.deepEqual(
            (await query('SELECT * FROM auth_session WHERE user_id=$1 ORDER BY id', [actor])).rows,
            before,
          );
          const active = await Promise.all(
            Array.from({ length: 5 }, (_, i) =>
              post('session-activity', {}, i % 2, { Cookie: cookie }),
            ),
          );
          assert.ok(active.every((r) => r.status === 200));
          const renewed = await active[0].json();
          const row = (await query('SELECT * FROM auth_session WHERE id=$1', [renewed.session.id]))
            .rows[0];
          assert.ok(row.expires_at.getTime() > Date.now() + 29.99 * 86400000);
          await post('session-activity', {}, 0, { Cookie: cookie });
          assert.equal(
            (
              await query('SELECT updated_at FROM auth_session WHERE id=$1', [row.id])
            ).rows[0].updated_at.getTime(),
            row.updated_at.getTime(),
          );
          assert.ok(active.some((r) => r.headers.get('set-cookie')?.includes('Max-Age=2592000')));
        },
      );
      await t.test(
        'expired, revoked and tampered credentials are rejected immediately without renewal or cache grants',
        async () => {
          await resetLimits();
          const expiredCookie = cookieOf(await signin('other@example.test'));
          await query(
            "UPDATE auth_session SET expires_at=clock_timestamp()-interval '1 second' WHERE user_id=$1",
            [other],
          );
          assert.equal(
            (await post('session-activity', {}, 0, { Cookie: expiredCookie })).status,
            401,
          );
          const id = (await sessions.withCurrent(headers(cookie))).data.session.id;
          await query('UPDATE auth_session SET revoked_at=clock_timestamp() WHERE id=$1', [id]);
          assert.equal((await current(cookie, 1)).status, 401);
          assert.equal((await post('session-activity', {}, 0, { Cookie: cookie })).status, 401);
          assert.equal(
            (await current(cookie.replace(/session_token=./, 'session_token=X'))).status,
            401,
          );
          assert.equal((await current('')).status, 401);
          assert.equal((await current(secondCookie)).status, 200);
        },
      );
      await t.test(
        'rotation invalidates the old credential atomically and rollback preserves the original session',
        async () => {
          const original = (await sessions.withCurrent(headers(secondCookie))).data;
          await assert.rejects(
            sessions.withCurrent(headers(secondCookie), false, async (client, identity) => {
              await sessions.mutate(client, identity, 'rotate-current');
              throw new Error('synthetic credential write failure');
            }),
            /synthetic/,
          );
          assert.equal((await current(secondCookie)).status, 200);
          const rotated = await sessions.withCurrent(
            headers(secondCookie),
            false,
            (client, identity) => sessions.mutate(client, identity, 'rotate-current'),
          );
          const newCookie = rotated.data.cookies.map((c) => c.split(';')[0]).join('; ');
          assert.notEqual(rotated.data.id, original.session.id);
          assert.equal((await current(secondCookie, 1)).status, 401);
          assert.equal((await current(newCookie, 1)).status, 200);
          secondCookie = newCookie;
        },
      );
      await t.test(
        'revocation cannot race renewal into reviving a session; other-session revocation preserves the actor',
        async () => {
          await resetLimits();
          const another = cookieOf(await signin('actor@example.test'));
          let acquired;
          const locked = new Promise((resolve) => {
            acquired = resolve;
          });
          let release;
          const gate = new Promise((resolve) => {
            release = resolve;
          });
          const mutation = sessions.withCurrent(
            headers(another),
            false,
            async (client, identity) => {
              acquired();
              await gate;
              await sessions.mutate(client, identity, 'current');
            },
          );
          await locked;
          const renewal = sessions.withCurrent(headers(another), true);
          release();
          await mutation;
          await assert.rejects(renewal, SessionUnauthorized);
          await sessions.withCurrent(headers(secondCookie), false, (client, identity) =>
            sessions.mutate(client, identity, 'others'),
          );
          assert.equal((await current(secondCookie)).status, 200);
          assert.equal((await current(another)).status, 401);
        },
      );
      await t.test(
        'failed session persistence rolls back issuance and retains the existing session and rolling failures',
        async () => {
          await resetLimits();
          assert.equal((await signin('actor@example.test', 'bad')).status, 401);
          const before = (await query('SELECT id FROM auth_session ORDER BY id')).rows;
          await query(`CREATE FUNCTION reject_session_insert() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic session failure'; END $$;
          CREATE TRIGGER reject_session_insert BEFORE INSERT ON auth_session FOR EACH ROW EXECUTE FUNCTION reject_session_insert()`);
          const previousError = console.error;
          console.error = () => {};
          let failed;
          try {
            failed = await signin('actor@example.test');
          } finally {
            console.error = previousError;
            await query('DROP TRIGGER reject_session_insert ON auth_session');
          }
          assert.equal(failed.status, 503);
          assert.equal(failed.headers.get('set-cookie'), null);
          assert.deepEqual((await query('SELECT id FROM auth_session ORDER BY id')).rows, before);
          assert.equal(
            (
              await query(
                "SELECT * FROM auth_signin_attempt WHERE scope='failure:actor@example.test'",
              )
            ).rowCount,
            1,
          );
          assert.equal((await current(secondCookie)).status, 200);
          assert.equal((await signin('actor@example.test')).status, 200);
        },
      );
      await t.test(
        'CSRF writes, internal library paths and unapproved returns never bypass the owned surface',
        async () => {
          await resetLimits();
          const bad = await post(
            'sign-in',
            { email: 'actor@example.test', password: 'Abcdef1!' },
            0,
            { Origin: 'https://evil.test' },
          );
          assert.equal(bad.status, 403);
          assert.equal(
            (
              await post('session-activity', {}, 0, {
                Cookie: secondCookie,
                Origin: 'https://evil.test',
              })
            ).status,
            403,
          );
          assert.equal((await post('internal-managed-session', { userId: actor })).status, 404);
          for (const value of [
            'https://evil.test/account',
            '//evil.test/account',
            '/discovery',
            '/onboarding',
            '/account?other=1',
            '/account#secret',
            '/api/v1/auth/sign-in',
            'javascript:alert(1)',
            '/\\evil.test',
          ])
            assert.equal(allowedReturnTarget(value, origin), '/account');
          const result = await post('sign-in', {
            email: 'actor@example.test',
            password: 'Abcdef1!',
            returnTo: 'https://evil.test/account',
          });
          assert.deepEqual(await result.json(), { status: 'signed-in', destination: '/account' });
        },
      );
      await t.test(
        'all-session revocation covers every session of the owner and preserves other accounts',
        async () => {
          await resetLimits();
          const otherCookie = cookieOf(await signin('other@example.test'));
          await sessions.withCurrent(headers(secondCookie), false, (client, identity) =>
            sessions.mutate(client, identity, 'all'),
          );
          assert.equal((await current(secondCookie, 1)).status, 401);
          assert.equal(
            (
              await query('SELECT * FROM auth_session WHERE user_id=$1 AND revoked_at IS NULL', [
                actor,
              ])
            ).rowCount,
            0,
          );
          assert.equal((await current(otherCookie, 1)).status, 200);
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
