import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createDatabase } from '@tender/database';
import { migrateTestSchema } from '../../../scripts/test-migrations.mjs';
import { createApplication } from '../dist/application.js';
import { SessionService } from '../dist/auth/session.service.js';
import { PasswordChangeService } from '../dist/auth/password-change.service.js';
import { PasswordResetService } from '../dist/auth/password-reset.service.js';
import { deliverAuthMail } from '../../worker/dist/auth-mail.js';
import { runSessionCleanup } from '../../worker/dist/session-cleanup.js';
const old = 'Abcdef1!',
  fresh = 'Newpass2!';
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
test(
  'AUTH-09 actual credential/session HTTP transitions, lineage, races and rollback',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const schema = `change_${randomUUID().replaceAll('-', '')}`;
    const admin = createDatabase(process.env.TEST_DATABASE_URL);
    await admin.pool.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL);
    url.searchParams.set('options', `-csearch_path=${schema}`);
    const db = createDatabase(url.toString()),
      q = (s, a) => db.pool.query(s, a);
    const secret = 'change-only-secret-with-more-than-thirty-two-characters',
      origin = 'https://tender.test';
    const keys = [
      'DATABASE_URL',
      'BETTER_AUTH_SECRET',
      'PUBLIC_APP_ORIGIN',
      'NODE_ENV',
      'TRUSTED_PROXY_IPS',
    ];
    const previous = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    Object.assign(process.env, {
      DATABASE_URL: url.toString(),
      BETTER_AUTH_SECRET: secret,
      PUBLIC_APP_ORIGIN: origin,
      NODE_ENV: 'test',
      TRUSTED_PROXY_IPS: '',
    });
    const apps = [],
      sessions = new SessionService(db, secret, origin);
    const service = (database = db) =>
      new PasswordChangeService(new SessionService(database, secret, origin), secret, origin);
    const cookie = (r) =>
      r.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ');
    const headers = (c) => new Headers({ cookie: c });
    let bases;
    const post = (path, data, c = '', i = 0, extra = {}) =>
      fetch(`${bases[i]}/api/v1/auth/${path}`, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: c, ...extra },
        body: JSON.stringify(data),
      });
    const access = (c, i = 0) =>
      fetch(`${bases[i]}/api/v1/auth/current-session`, { headers: { Cookie: c } });
    const login = (email, password = old, i = 0, c = '') =>
      post('sign-in', { email, password }, c, i);
    const body = (a, password = fresh, current = old) => ({
      expectedSessionId: a.context.sessionId,
      currentPassword: current,
      newPassword: password,
      confirmPassword: password,
    });
    const snapshot = async () =>
      Promise.all(
        [
          'auth_user',
          'auth_account',
          'auth_session',
          'auth_logout_binding',
          'auth_email_link',
          'auth_email_request',
          'auth_signin_cooldown',
          'auth_mail_outbox',
        ].map(async (table) => (await q(`SELECT * FROM ${table} ORDER BY 1,2`)).rows),
      );
    const rotate = (a, password = fresh, current = old, i = 0) =>
      post('password-changes', body(a, password, current), a.cookie, i);
    let count = 0;
    async function actor() {
      await q('TRUNCATE auth_signin_attempt,auth_signin_cooldown,auth_email_request');
      const email = `change-${++count}@example.test`;
      assert.equal((await post('sign-up', { email, password: old })).status, 202);
      const job = (await q('SELECT url FROM auth_mail_outbox WHERE recipient=$1', [email])).rows[0];
      assert.deepEqual(
        await (await post('verify-email', { token: new URL(job.url).hash.slice(1) })).json(),
        { verified: true },
      );
      const r = await login(email),
        device = cookie(await login(email, old, 1));
      assert.equal(r.status, 200);
      const setup = await post('sign-out-context', {}, cookie(r));
      const context = await setup.json();
      return {
        email,
        userId: context.userId,
        context,
        cookie: cookie(r) + '; ' + cookie(setup),
        device,
      };
    }
    function pause(matches) {
      const entered = deferred(),
        gate = deferred();
      let once = true;
      return {
        entered,
        release: gate.resolve,
        database: {
          pool: {
            connect: async () => {
              const c = await db.pool.connect();
              return {
                query: async (sql, args) => {
                  const r = await c.query(sql, args);
                  if (once && matches(typeof sql === 'string' ? sql : sql.text, args)) {
                    once = false;
                    entered.resolve();
                    await gate.promise;
                  }
                  return r;
                },
                release: () => c.release(),
              };
            },
          },
        },
      };
    }
    try {
      await migrateTestSchema(db, schema);
      for (let i = 0; i < 2; i++) {
        const app = await createApplication({ logger: false });
        await app.listen(0, '127.0.0.1');
        apps.push(app);
      }
      bases = await Promise.all(apps.map((app) => app.getUrl()));
      await t.test(
        'real change rotates signed cookie, revokes all previous sessions on both replicas, preserves B and real sign-in',
        async () => {
          const a = await actor(),
            b = await actor();
          const r = await rotate(a);
          assert.equal(r.status, 200);
          const result = await r.json();
          assert.equal(result.status, 'changed');
          assert.notEqual(result.session.id, a.context.sessionId);
          assert.equal(result.context.installationId, a.context.installationId);
          assert.ok(
            r.headers
              .getSetCookie()
              .some(
                (c) => c.includes('HttpOnly') && c.includes('Secure') && c.includes('SameSite=Lax'),
              ),
          );
          assert.equal(r.headers.get('cache-control'), 'no-store');
          assert.equal(r.headers.get('vary'), 'Cookie');
          for (let i = 0; i < 2; i++) {
            assert.equal((await access(a.cookie, i)).status, 401);
            assert.equal((await access(a.device, i)).status, 401);
            assert.equal((await access(cookie(r), i)).status, 200);
            assert.equal((await access(b.cookie, i)).status, 200);
          }
          const row = (await q('SELECT * FROM auth_session WHERE id=$1', [result.session.id]))
            .rows[0];
          assert.ok(Math.abs(row.expires_at - row.updated_at - 30 * 86400000) < 1000);
          assert.equal(row.ip_address, '127.0.0.1');
          assert.equal((await login(a.email, old)).status, 401);
          assert.equal((await login(a.email, fresh)).status, 200);
          assert.equal(
            (
              await post(
                'sign-out',
                { ...result.context, version: 1, operationId: randomUUID() },
                cookie(r),
              )
            ).status,
            200,
          );
          assert.equal((await access(cookie(r))).status, 401);
        },
      );
      await t.test(
        'wrong current, malformed policy, mismatch, unchanged and stale session preserve full state',
        async () => {
          const a = await actor();
          const before = await snapshot();
          for (const current of ['wrong', '', old + ' ', 'پاسخ']) {
            const r = await rotate(a, fresh, current);
            assert.equal((await r.json()).status, 'incorrect-current');
            assert.equal(r.headers.get('set-cookie'), null);
            assert.deepEqual(await snapshot(), before);
          }
          for (const value of [
            'Abcd1!x',
            'A'.repeat(15) + '1!',
            'abcdef1!',
            'ABCDEFG!',
            'Abcdef12',
            'Abcde1! ',
            'Abcde1!\n',
            'Abcde1!\t',
            'Abcde1!😀',
            'Abcde1!۱',
            'رمزAbc1!',
          ]) {
            assert.equal((await rotate(a, value)).status, 400);
            assert.deepEqual(await snapshot(), before);
          }
          assert.equal(
            (
              await post(
                'password-changes',
                { ...body(a), confirmPassword: 'Otherpass3!' },
                a.cookie,
              )
            ).status,
            400,
          );
          assert.equal((await rotate(a, old)).status, 200);
          assert.equal((await (await rotate(a, old)).json()).status, 'unchanged');
          assert.equal(
            (await post('password-changes', { ...body(a), expectedSessionId: 'other' }, a.cookie))
              .status,
            409,
          );
          assert.deepEqual(await snapshot(), before);
          for (const value of ['ABCDEFG1!', 'ABCDE12!', 'A'.repeat(14) + '1!']) {
            const next = await actor();
            assert.equal((await (await rotate(next, value)).json()).status, 'changed');
          }
        },
      );
      await t.test(
        'signed session and exact CSRF required; bare IDs, installation-only, restricted and stale B forms denied',
        async () => {
          const a = await actor(),
            b = await actor();
          const installation = a.cookie
            .split('; ')
            .filter((c) => c.startsWith('__Secure-tender.logout-installation='))
            .join('; ');
          for (const c of ['', installation, '__Secure-better-auth.session_token=tampered'])
            assert.equal((await post('password-changes', body(a), c)).status, 401);
          for (const extra of [
            { Origin: '' },
            { Origin: 'null' },
            { Origin: 'https://evil.test' },
            { 'Content-Type': 'text/plain' },
          ])
            assert.equal((await post('password-changes', body(a), a.cookie, 0, extra)).status, 403);
          for (const extra of [
            { userId: b.userId },
            { sessionId: b.context.sessionId },
            { revokeOtherSessions: false },
          ])
            assert.equal(
              (await post('password-changes', { ...body(a), ...extra }, a.cookie)).status,
              400,
            );
          const before = await snapshot();
          assert.equal((await post('password-changes', body(a), b.cookie)).status, 409);
          assert.deepEqual(await snapshot(), before);
          for (const status of ['suspended', 'deactivated']) {
            await q('UPDATE auth_user SET status=$1 WHERE id=$2', [status, a.userId]);
            assert.equal((await rotate(a)).status, 401);
          }
          await q("UPDATE auth_user SET status='active',email_verified=false WHERE id=$1", [
            a.userId,
          ]);
          assert.equal((await rotate(a)).status, 401);
          await q('UPDATE auth_user SET email_verified=true WHERE id=$1', [a.userId]);
          for (const sql of [
            "UPDATE auth_session SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
            'UPDATE auth_session SET revoked_at=clock_timestamp() WHERE id=$1',
            'DELETE FROM auth_session WHERE id=$1',
          ]) {
            await q(sql, [a.context.sessionId]);
            assert.equal((await rotate(a)).status, 401);
          }
        },
      );
      await t.test(
        'credential/noop/revoke/create/binding/deferred-COMMIT failures fully roll back and allow retry',
        async () => {
          for (const fault of [
            'credential',
            'noop',
            'revoke',
            'create',
            'binding',
            'binding-noop',
            'commit',
          ]) {
            const a = await actor(),
              before = await snapshot();
            const table = ['credential', 'noop'].includes(fault)
              ? 'auth_account'
              : fault.startsWith('binding')
                ? 'auth_logout_binding'
                : 'auth_session';
            const operation =
              fault === 'create' || fault.startsWith('binding') ? 'INSERT' : 'UPDATE';
            await q(
              `CREATE OR REPLACE FUNCTION change_fault() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${fault.endsWith('noop') ? 'RETURN NULL;' : "RAISE EXCEPTION 'synthetic change failure';"} END $$`,
            );
            await q(
              fault === 'commit'
                ? `CREATE CONSTRAINT TRIGGER change_fault AFTER UPDATE ON auth_session DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION change_fault()`
                : `CREATE TRIGGER change_fault BEFORE ${operation} ON ${table} FOR EACH ROW EXECUTE FUNCTION change_fault()`,
            );
            const original = console.error;
            console.error = () => {};
            try {
              const r = await rotate(a);
              assert.equal(r.status, 503, fault);
              assert.equal(r.headers.get('set-cookie'), null);
            } finally {
              console.error = original;
              await q(`DROP TRIGGER change_fault ON ${table}`);
            }
            assert.deepEqual(await snapshot(), before, fault);
            assert.equal((await (await rotate(a)).json()).status, 'changed');
          }
        },
      );
      await t.test(
        'same-cookie and different-session simultaneous changes admit exactly one winner',
        async () => {
          for (const same of [true, false]) {
            const a = await actor();
            const second = same
              ? a
              : {
                  ...a,
                  cookie: a.device,
                  context: {
                    ...a.context,
                    sessionId: (await (await access(a.device)).json()).session.id,
                  },
                };
            const replies = await Promise.all([rotate(a), rotate(second, 'Otherpass3!', old, 1)]);
            assert.deepEqual(replies.map((r) => r.status).sort(), [200, 401]);
            const live = (
              await q(
                'SELECT count(*)::int AS count FROM auth_session WHERE user_id=$1 AND revoked_at IS NULL',
                [a.userId],
              )
            ).rows[0].count;
            assert.equal(live, 1);
          }
        },
      );
      await t.test(
        'old queued logout revokes repeated successors after cleanup without expiring independent same-account or B cookies',
        async () => {
          const a = await actor();
          const first = await rotate(a),
            r1 = await first.json();
          const second = await rotate(
              { ...a, cookie: cookie(first), context: r1.context },
              'Otherpass3!',
              fresh,
            ),
            r2 = await second.json();
          assert.equal(r2.status, 'changed');
          const independent = await login(a.email, 'Otherpass3!', 0, cookie(second));
          assert.equal(independent.status, 200);
          const intent = { ...a.context, version: 1, operationId: randomUUID() };
          await q('DELETE FROM auth_session WHERE id=ANY($1::text[])', [
            [a.context.sessionId, r1.session.id],
          ]);
          const c = await post(
            'sign-out',
            intent,
            cookie(independent) +
              '; ' +
              cookie(second)
                .split('; ')
                .filter((v) => v.startsWith('__Secure-tender.logout-installation='))
                .join('; '),
          );
          assert.equal(c.status, 200);
          assert.equal(c.headers.get('set-cookie'), null);
          assert.equal((await access(cookie(second))).status, 401);
          assert.equal((await access(cookie(independent))).status, 200);
          assert.equal((await post('sign-out', intent, cookie(second))).status, 200);
          const b = await actor();
          const after = await post('sign-out', intent, b.cookie);
          assert.equal(after.status, 401);
          assert.equal((await access(b.cookie)).status, 200);
          // Correct installation proof, unrelated current B: acknowledge original without touching B's cookie.
          const install = cookie(second)
            .split('; ')
            .filter((v) => v.startsWith('__Secure-tender.logout-installation='))
            .join('; ');
          const scoped = await post(
            'sign-out',
            intent,
            cookie(await login(b.email)) + '; ' + install,
          );
          assert.equal(scoped.status, 200);
          assert.equal(scoped.headers.get('set-cookie'), null);
        },
      );
      await t.test(
        'renewal and context refresh retain every predecessor for old queued logout',
        async () => {
          for (const refresh of ['session-activity', 'sign-out-context']) {
            const a = await actor();
            const first = await rotate(a),
              r1 = await first.json();
            const second = await rotate(
                { ...a, cookie: cookie(first), context: r1.context },
                'Otherpass3!',
                fresh,
              ),
              r2 = await second.json();
            assert.equal(r2.status, 'changed');
            // Model a chain nearing its original retention boundary before renewal.
            await q(
              `UPDATE auth_logout_binding SET expires_at=clock_timestamp()+interval '1 day'
               WHERE user_id=$1`,
              [a.userId],
            );
            await q(
              `UPDATE auth_session SET updated_at=clock_timestamp()-interval '2 days',
               expires_at=date_trunc('milliseconds',clock_timestamp())+interval '1 hour' WHERE id=$1`,
              [r2.session.id],
            );
            const refreshed = await post(refresh, {}, cookie(second));
            assert.equal(refreshed.status, 200);
            const retained = (
              await q(
                `SELECT bool_and(b.expires_at>=s.expires_at+interval '30 days') AS valid
               FROM auth_logout_binding b JOIN auth_session s ON s.id=$2 WHERE b.user_id=$1`,
                [a.userId, r2.session.id],
              )
            ).rows[0];
            assert.equal(retained.valid, true, `${refresh} must retain the full ancestor chain`);
            const c = cookie(refreshed) + '; ' + cookie(second);
            const intent = { ...a.context, version: 1, operationId: randomUUID() };
            assert.equal((await post('sign-out', intent, c)).status, 200);
            assert.equal((await access(cookie(second))).status, 401);
          }
        },
      );
      await t.test(
        'expiry after credential write rolls back, renewal/sign-in cannot revive revoked sessions',
        async () => {
          const a = await actor();
          await q(
            "UPDATE auth_session SET expires_at=clock_timestamp()+interval '1 second' WHERE id=$1",
            [a.context.sessionId],
          );
          const held = pause((s) => s.startsWith('SELECT password FROM auth_account'));
          const before = await snapshot(),
            pending = service(held.database).submit(body(a), headers(a.cookie), '127.0.0.1');
          await held.entered.promise;
          await new Promise((r) => setTimeout(r, 1100));
          held.release();
          await assert.rejects(pending);
          assert.deepEqual(await snapshot(), before);
          const b = await actor(),
            lock = pause((s) => s.startsWith('SELECT password FROM auth_account'));
          const changing = service(lock.database).submit(body(b), headers(b.cookie), '127.0.0.1');
          await lock.entered.promise;
          const signing = login(b.email, old, 1),
            renewing = post('session-activity', {}, b.device, 1);
          lock.release();
          await changing;
          assert.equal((await signing).status, 401);
          assert.equal((await renewing).status, 401);
        },
      );
      await t.test(
        'logout lock orders include newly committed rotation and deny a later change',
        async () => {
          const a = await actor(),
            held = pause((s) => s.startsWith('SELECT password FROM auth_account'));
          const changing = service(held.database).submit(body(a), headers(a.cookie), '127.0.0.1');
          await held.entered.promise;
          const logout = post(
            'sign-out',
            { ...a.context, version: 1, operationId: randomUUID() },
            a.cookie,
            1,
          );
          held.release();
          const result = await changing;
          assert.equal((await logout).status, 200);
          assert.equal(
            (await access(result.cookies.map((c) => c.split(';')[0]).join('; '))).status,
            401,
          );
          const b = await actor();
          assert.equal(
            (
              await post(
                'sign-out',
                { ...b.context, version: 1, operationId: randomUUID() },
                b.cookie,
              )
            ).status,
            200,
          );
          assert.equal((await rotate(b)).status, 401);
        },
      );
      await t.test(
        'real recovery reset before/after change never revives a credential or session',
        async () => {
          for (const resetFirst of [true, false]) {
            const a = await actor();
            assert.equal(
              (await post('password-recovery-requests', { email: a.email })).status,
              202,
            );
            const mail = [];
            while (
              await deliverAuthMail(db, { sendMail: async (m) => mail.push(m) }, 'auth@tender.test')
            ) {
              /* finite persisted jobs */
            }
            const text = mail.find(
              (m) => m.to === a.email && m.text.includes('/password/reset#'),
            ).text;
            const token = new URL(
              text.match(/https:\/\/tender.test\/password\/reset#[A-Za-z0-9_-]{43}/)[0],
            ).hash.slice(1);
            const held = pause((sql) => sql.startsWith('SELECT password FROM auth_account'));
            const reset = (database = db) =>
              new PasswordResetService(database, sessions, secret, origin).submit(
                { token, newPassword: 'Otherpass3!', confirmPassword: 'Otherpass3!' },
                new Headers(),
              );
            if (resetFirst) {
              const resetting = reset(held.database);
              await held.entered.promise;
              const denied = assert.rejects(
                service().submit(body(a), headers(a.cookie), '127.0.0.1'),
              );
              held.release();
              await resetting;
              await denied;
              assert.equal((await rotate(a)).status, 401);
            } else {
              const changing = service(held.database).submit(
                body(a),
                headers(a.cookie),
                '127.0.0.1',
              );
              await held.entered.promise;
              const resetting = reset();
              held.release();
              const result = await changing;
              await resetting;
              assert.equal(
                (await access(result.cookies.map((c) => c.split(';')[0]).join('; '))).status,
                401,
              );
            }
            assert.equal((await login(a.email, 'Otherpass3!')).status, 200);
          }
        },
      );
      await t.test(
        'missing canonical credentials cannot silently create or write another provider',
        async () => {
          for (const mode of ['missing', 'null', 'noncanonical']) {
            const a = await actor();
            await q(
              mode === 'missing'
                ? 'DELETE FROM auth_account WHERE user_id=$1'
                : mode === 'null'
                  ? 'UPDATE auth_account SET password=NULL WHERE user_id=$1'
                  : "UPDATE auth_account SET account_id='not-canonical' WHERE user_id=$1",
              [a.userId],
            );
            const before = await snapshot();
            const log = console.error;
            console.error = () => {};
            try {
              assert.equal((await rotate(a)).status, 503);
            } finally {
              console.error = log;
            }
            assert.deepEqual(await snapshot(), before);
          }
        },
      );
      await t.test(
        'account restriction lock orders never permit a restricted replacement',
        async () => {
          const a = await actor(),
            held = pause((sql) => sql.startsWith('SELECT password FROM auth_account'));
          const changing = service(held.database).submit(body(a), headers(a.cookie), '127.0.0.1');
          await held.entered.promise;
          const restrict = q("UPDATE auth_user SET status='suspended' WHERE id=$1", [a.userId]);
          held.release();
          const changed = await changing;
          await restrict;
          assert.equal(
            (await access(changed.cookies.map((c) => c.split(';')[0]).join('; '))).status,
            401,
          );
          const b = await actor(),
            blocker = await db.pool.connect();
          try {
            await blocker.query('BEGIN');
            await blocker.query("UPDATE auth_user SET status='suspended' WHERE id=$1", [b.userId]);
            const blocked = service().submit(body(b), headers(b.cookie), '127.0.0.1');
            const denied = assert.rejects(blocked);
            await blocker.query('COMMIT');
            await denied;
            assert.equal((await access(b.cookie)).status, 401);
            assert.equal(
              (
                await q('SELECT count(*)::int AS count FROM auth_session WHERE user_id=$1', [
                  b.userId,
                ])
              ).rows[0].count,
              2,
            );
          } finally {
            await blocker.query('ROLLBACK');
            blocker.release();
          }
        },
      );
      await t.test(
        'session and lineage query review with ten thousand unrelated rows',
        async () => {
          const a = await actor(),
            b = await actor();
          await q(
            `INSERT INTO auth_session(id,token,user_id,expires_at)
          SELECT 'perf-session-'||n,'perf-token-'||n,$1,clock_timestamp()+interval '30 days' FROM generate_series(1,10000) n`,
            [b.userId],
          );
          await q(
            `INSERT INTO auth_logout_binding(installation_id,session_id,user_id,expires_at)
          SELECT $1,'perf-session-'||n,$2,clock_timestamp()+interval '60 days' FROM generate_series(1,10000) n`,
            [randomUUID(), b.userId],
          );
          const lookup = (
            await q(
              `EXPLAIN (ANALYZE,FORMAT JSON) SELECT id,password FROM auth_account
          WHERE user_id=$1 AND provider_id='credential' AND account_id=$1`,
              [a.userId],
            )
          ).rows[0]['QUERY PLAN'][0];
          const revocation = (
            await q(
              `EXPLAIN (ANALYZE,FORMAT JSON) UPDATE auth_session
          SET revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE user_id=$1 AND id<>$2`,
              [a.userId, a.context.sessionId],
            )
          ).rows[0]['QUERY PLAN'][0];
          const lineage = (
            await q(
              `EXPLAIN (ANALYZE,FORMAT JSON) WITH RECURSIVE successors AS (
          SELECT session_id FROM auth_logout_binding WHERE installation_id=$1 AND user_id=$2 AND session_id=$3
          UNION SELECT b.session_id FROM auth_logout_binding b JOIN successors s ON b.rotated_from_session_id=s.session_id
            WHERE b.installation_id=$1 AND b.user_id=$2) SELECT session_id FROM successors`,
              [a.context.installationId, a.userId, a.context.sessionId],
            )
          ).rows[0]['QUERY PLAN'][0];
          t.diagnostic(
            JSON.stringify({
              canonicalMs: lookup['Execution Time'],
              revocationMs: revocation['Execution Time'],
              lineageMs: lineage['Execution Time'],
            }),
          );
          assert.ok(JSON.stringify(lineage).includes('auth_logout_binding_predecessor'));
        },
      );
      await t.test(
        'actual cleanup overlap skips locked rows and never deletes a live replacement',
        async () => {
          const a = await actor(),
            held = pause((s) => s.startsWith('UPDATE auth_session SET revoked_at='));
          const changing = service(held.database).submit(body(a), headers(a.cookie), '127.0.0.1');
          await held.entered.promise;
          const cleaning = runSessionCleanup(db, { maxBatches: 1, log: () => {} }).catch(
            (error) => error,
          );
          held.release();
          const changed = await changing;
          await cleaning;
          await runSessionCleanup(db, { log: () => {} });
          assert.equal(
            (await access(changed.cookies.map((c) => c.split(';')[0]).join('; '))).status,
            200,
          );
        },
      );
    } finally {
      await Promise.all(apps.map((app) => app.close()));
      await db.close();
      await admin.pool.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.close();
      for (const key of keys)
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
    }
  },
);
