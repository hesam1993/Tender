import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createDatabase } from '@tender/database';
import { migrateTestSchema } from '../../../scripts/test-migrations.mjs';
import { createApplication } from '../dist/application.js';
import { PasswordResetService } from '../dist/auth/password-reset.service.js';
import { SessionService } from '../dist/auth/session.service.js';
import { SignInService } from '../dist/auth/sign-in.service.js';
import { PasswordRecoveryService } from '../dist/auth/password-recovery.service.js';
import { deliverAuthMail } from '../../worker/dist/auth-mail.js';
import { runSessionCleanup } from '../../worker/dist/session-cleanup.js';
const oldPassword = 'Abcdef1!',
  newPassword = 'Newpass2!';
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};
test(
  'AUTH-08 real proof/library/HTTP/session transitions, isolation, races and rollback',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const schema = `reset_consume_${randomUUID().replaceAll('-', '')}`;
    const admin = createDatabase(process.env.TEST_DATABASE_URL);
    await admin.pool.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL);
    url.searchParams.set('options', `-csearch_path=${schema}`);
    const db = createDatabase(url.toString()),
      q = (s, a) => db.pool.query(s, a);
    const secret = 'reset-consumer-only-secret-with-more-than-thirty-two-characters',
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
    const apps = [];
    const sessions = new SessionService(db, secret, origin);
    const service = (database = db) => new PasswordResetService(database, sessions, secret, origin);
    const body = (token, password = newPassword) => ({
      token,
      newPassword: password,
      confirmPassword: password,
    });
    const cookies = (r) =>
      r.headers
        .getSetCookie()
        .map((s) => s.split(';')[0])
        .join('; ');
    let counter = 0;
    try {
      await migrateTestSchema(db, schema);
      for (let i = 0; i < 2; i++) {
        const app = await createApplication({ logger: false });
        await app.listen(0, '127.0.0.1');
        apps.push(app);
      }
      const bases = await Promise.all(apps.map((a) => a.getUrl()));
      const post = (path, data, i = 0, headers = {}) =>
        fetch(`${bases[i]}/api/v1/auth/${path}`, {
          method: 'POST',
          headers: { Origin: origin, 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify(data),
        });
      const access = (cookie, i = 0) =>
        fetch(`${bases[i]}/api/v1/auth/current-session`, { headers: { Cookie: cookie } });
      const login = (email, password = oldPassword, i = 0) =>
        post('sign-in', { email, password }, i);
      const snapshot = async () =>
        Promise.all(
          [
            'auth_user',
            'auth_account',
            'auth_session',
            'auth_email_link',
            'auth_email_request',
            'auth_logout_binding',
            'auth_signin_cooldown',
          ].map(async (table) => (await q(`SELECT * FROM ${table} ORDER BY 1,2`)).rows),
        );
      const age = (email) =>
        q(
          "UPDATE auth_email_request SET created_at=clock_timestamp()-interval '61 seconds' WHERE scope=$1",
          [`reset:${email}`],
        );
      const verificationTokens = new Map();
      async function issue(email) {
        assert.equal((await post('password-recovery-requests', { email })).status, 202);
        const mail = [];
        while (
          await deliverAuthMail(db, { sendMail: async (m) => mail.push(m) }, 'auth@tender.test')
        ) {
          /* finite persisted jobs */
        }
        for (const m of mail) {
          const match = m.text.match(/https:\/\/tender.test\/verify-email#[A-Za-z0-9_-]{43}/);
          if (match) verificationTokens.set(m.to, new URL(match[0]).hash.slice(1));
        }
        const message = mail.find((m) => m.to === email && m.text.includes('/password/reset#'));
        assert.ok(message, 'actual recovery worker message');
        return new URL(
          message.text.match(/https:\/\/tender.test\/password\/reset#[A-Za-z0-9_-]{43}/)[0],
        ).hash.slice(1);
      }
      async function actor({ verified = true, status = 'active', sessionCount = 2 } = {}) {
        // Fixtures are independent scenarios; keep unrelated request traffic out of the IP window.
        await q("DELETE FROM auth_signin_attempt WHERE scope LIKE 'ip:%'");
        const email = `reset-${++counter}@example.test`;
        assert.equal((await post('sign-up', { email, password: oldPassword })).status, 202);
        await q('UPDATE auth_user SET email_verified=$2,status=$3 WHERE email=$1', [
          email,
          verified,
          status,
        ]);
        const user = (await q('SELECT * FROM auth_user WHERE email=$1', [email])).rows[0];
        const device = [];
        if (verified && status === 'active')
          for (let i = 0; i < sessionCount; i++) {
            const r = await login(email, oldPassword, i % 2);
            assert.equal(r.status, 200);
            device.push(cookies(r));
          }
        const token = await issue(email);
        return { email, user, device, token };
      }
      await t.test(
        'real worker proof inspection is non-consuming; reset revokes all devices on both instances and changes real sign-in',
        async () => {
          const a = await actor(),
            b = await actor();
          const before = await snapshot();
          for (let i = 0; i < 2; i++) {
            const r = await post('password-reset-checks', { token: a.token }, i);
            assert.deepEqual(await r.json(), { valid: true });
            assert.equal(r.headers.get('cache-control'), 'no-store');
            assert.equal(r.headers.get('set-cookie'), null);
          }
          assert.deepEqual(await snapshot(), before);
          const r = await post('password-resets', body(a.token), 1, { Cookie: b.device[0] });
          assert.equal(r.status, 202);
          assert.deepEqual(await r.json(), {
            status: 'reset',
            destination: '/signin',
            userId: a.user.id,
            incomingSessionInvalidated: false,
          });
          assert.equal(r.headers.get('set-cookie'), null);
          for (const c of a.device)
            for (let i = 0; i < 2; i++) assert.equal((await access(c, i)).status, 401);
          assert.equal((await access(b.device[0])).status, 200);
          assert.equal((await login(a.email)).status, 401);
          assert.equal((await login(a.email, newPassword)).status, 200);
          assert.deepEqual(await (await post('password-resets', body(a.token))).json(), {
            status: 'invalid',
          });
          assert.equal(
            (
              await q("SELECT * FROM auth_email_link WHERE email=$1 AND purpose='verification'", [
                a.email,
              ])
            ).rowCount,
            1,
          );
          assert.equal(
            (await q('SELECT * FROM auth_session WHERE user_id=$1', [a.user.id])).rowCount,
            3,
          );
        },
      );
      await t.test(
        'exact transport and strict input reject before mutation; unknown/purpose/owner/credential binding stays generic',
        async () => {
          const a = await actor();
          for (const path of [
            'password-resets',
            'password-reset-checks',
            'internal-recovery-credential',
            'reset-password',
            'internal-managed-session',
          ])
            assert.equal((await fetch(`${bases[0]}/api/v1/auth/${path}`)).status, 404);
          for (const path of [
            'internal-recovery-credential',
            'reset-password',
            'internal-managed-session',
          ])
            assert.equal((await post(path, {})).status, 404);
          const before = await snapshot();
          for (const path of ['password-reset-checks', 'password-resets']) {
            const payload = path.endsWith('checks') ? { token: a.token } : body(a.token);
            for (const headers of [
              { Origin: '' },
              { Origin: 'https://evil.test' },
              { 'Content-Type': 'text/plain' },
            ]) {
              const r = await post(path, payload, 0, headers);
              assert.equal(r.status, 403);
              assert.equal(r.headers.get('set-cookie'), null);
              assert.equal(r.headers.get('cache-control'), 'no-store');
            }
            for (const extra of [
              { userId: a.user.id },
              { email: a.email },
              { purpose: 'password-reset' },
              { token: 'bad' },
            ])
              assert.equal((await post(path, { ...payload, ...extra })).status, 400);
          }
          assert.equal(
            (await post('password-resets', { ...body(a.token), confirmPassword: 'Different3!' }))
              .status,
            400,
          );
          assert.equal((await post('password-resets', body(a.token, 'bad'))).status, 400);
          assert.deepEqual(
            await (await post('password-resets', body(a.token, oldPassword))).json(),
            { status: 'unchanged' },
          );
          assert.deepEqual(await snapshot(), before);
          for (const token of ['A'.repeat(43), verificationTokens.get(a.email)]) {
            assert.deepEqual(await (await post('password-reset-checks', { token })).json(), {
              valid: false,
            });
            assert.deepEqual(await (await post('password-resets', body(token))).json(), {
              status: 'invalid',
            });
          }
          await q(
            "UPDATE auth_email_link SET user_id=(SELECT id FROM auth_user WHERE email<>$1 LIMIT 1) WHERE email=$1 AND purpose='password-reset'",
            [a.email],
          );
          assert.deepEqual(await (await post('password-resets', body(a.token))).json(), {
            status: 'invalid',
          });
          await q(
            "UPDATE auth_email_link SET user_id=$2 WHERE email=$1 AND purpose='password-reset'",
            [a.email, a.user.id],
          );
          await q("UPDATE auth_account SET account_id='noncanonical' WHERE user_id=$1", [
            a.user.id,
          ]);
          assert.deepEqual(await (await post('password-reset-checks', { token: a.token })).json(), {
            valid: false,
          });
          assert.deepEqual(await (await post('password-resets', body(a.token))).json(), {
            status: 'invalid',
          });
          await q('DELETE FROM auth_account WHERE user_id=$1', [a.user.id]);
          assert.deepEqual(await (await post('password-resets', body(a.token))).json(), {
            status: 'invalid',
          });
        },
      );
      await t.test(
        'expired, replaced and stale inspected proofs cannot change credentials; concurrent resets admit one',
        async () => {
          const a = await actor();
          assert.deepEqual(await service().inspect({ token: a.token }), { valid: true });
          await age(a.email);
          const replacement = await issue(a.email);
          assert.deepEqual((await service().submit(body(a.token), new Headers())).data, {
            status: 'invalid',
          });
          await q(
            "UPDATE auth_email_link SET expires_at=clock_timestamp() WHERE email=$1 AND purpose='password-reset'",
            [a.email],
          );
          assert.deepEqual(await service().inspect({ token: replacement }), { valid: false });
          assert.deepEqual((await service().submit(body(replacement), new Headers())).data, {
            status: 'invalid',
          });
          const c = await actor();
          const results = await Promise.all([
            post('password-resets', body(c.token), 0),
            post('password-resets', body(c.token, 'Otherpass3!'), 1),
          ]);
          const data = await Promise.all(results.map((r) => r.json()));
          assert.deepEqual(data.map((d) => d.status).sort(), ['invalid', 'reset']);
          assert.equal(
            (
              await q('SELECT * FROM auth_session WHERE user_id=$1 AND revoked_at IS NULL', [
                c.user.id,
              ])
            ).rowCount,
            0,
          );
        },
      );
      await t.test(
        'credential, consumption, revocation and deferred commit faults each roll back all state and cookies, then retry',
        async () => {
          for (const fault of ['credential', 'noop', 'consume', 'revoke', 'commit']) {
            const a = await actor();
            const before = await snapshot();
            const table =
              fault === 'credential' || fault === 'noop'
                ? 'auth_account'
                : fault === 'consume'
                  ? 'auth_email_link'
                  : 'auth_session';
            const operation = fault === 'consume' ? 'DELETE' : 'UPDATE';
            await q(
              `CREATE OR REPLACE FUNCTION reset_fault() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${fault === 'noop' ? 'RETURN NULL;' : "RAISE EXCEPTION 'synthetic reset failure';"} END $$`,
            );
            await q(
              fault === 'commit'
                ? `CREATE CONSTRAINT TRIGGER reset_fault AFTER UPDATE ON auth_session DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION reset_fault()`
                : `CREATE TRIGGER reset_fault BEFORE ${operation} ON ${table} FOR EACH ROW EXECUTE FUNCTION reset_fault()`,
            );
            const original = console.error;
            console.error = () => {};
            try {
              const r = await post('password-resets', body(a.token), 1, { Cookie: a.device[0] });
              assert.equal(r.status, 503);
              assert.equal(r.headers.get('set-cookie'), null);
            } finally {
              console.error = original;
              await q(`DROP TRIGGER reset_fault ON ${table}`);
            }
            assert.deepEqual(await snapshot(), before);
            const retry = await post('password-resets', body(a.token), 0, { Cookie: a.device[0] });
            assert.equal((await retry.json()).status, 'reset');
            assert.ok(retry.headers.getSetCookie().some((s) => s.includes('Max-Age=0')));
          }
        },
      );
      // Interpose only a test-owned PoolClient scheduling boundary; every query/library write is real.
      function pausedDatabase(matches) {
        const entered = deferred(),
          gate = deferred();
        let once = true;
        return {
          entered,
          release: gate.resolve,
          database: {
            pool: {
              connect: async () => {
                const client = await db.pool.connect();
                return {
                  query: async (sql, args) => {
                    const result = await client.query(sql, args);
                    if (once && matches(typeof sql === 'string' ? sql : sql.text, args)) {
                      once = false;
                      entered.resolve();
                      await gate.promise;
                    }
                    return result;
                  },
                  release: () => client.release(),
                };
              },
            },
          },
        };
      }
      await t.test(
        'expiry after hashing/lock wait and after credential write rolls back at the final DB predicate',
        async () => {
          for (const stage of ['SELECT id,email', 'SELECT password FROM auth_account']) {
            const a = await actor();
            const pause = pausedDatabase((s) => s.includes(stage));
            const reset = service(pause.database).submit(body(a.token), new Headers());
            await pause.entered.promise;
            await q(
              "UPDATE auth_email_link SET expires_at=clock_timestamp() WHERE email=$1 AND purpose='password-reset'",
              [a.email],
            );
            pause.release();
            assert.equal((await reset).data.status, 'invalid');
            assert.equal((await login(a.email)).status, 200);
            assert.equal((await access(a.device[0])).status, 200);
          }
        },
      );
      await t.test(
        'reset and reissuance both lock orders enforce newest proof and single use',
        async () => {
          // Reset holds email/account locks first; issuance waits then creates the next proof.
          const a = await actor();
          await age(a.email);
          const paused = pausedDatabase((s) => s.includes('SELECT id,email'));
          const resetting = service(paused.database).submit(body(a.token), new Headers());
          await paused.entered.promise;
          const issuing = post('password-recovery-requests', { email: a.email }, 1);
          paused.release();
          assert.equal((await resetting).data.status, 'reset');
          assert.equal((await issuing).status, 202);
          assert.equal(
            (await service().submit(body(a.token), new Headers())).data.status,
            'invalid',
          );
          assert.equal(
            (
              await q("SELECT * FROM auth_email_link WHERE email=$1 AND purpose='password-reset'", [
                a.email,
              ])
            ).rowCount,
            1,
          );
          // Issuance holds email lock first; old consumer must re-read after the winning replacement.
          const b = await actor();
          await age(b.email);
          const held = pausedDatabase(
            (s, args) => s.includes('pg_advisory_xact_lock') && args?.[0] === `email:${b.email}`,
          );
          const issuingFirst = new PasswordRecoveryService(held.database, origin).submit(
            { email: b.email },
            'issue-first',
          );
          await held.entered.promise;
          const candidate = pausedDatabase((s) => s.includes('SELECT l.email,l.user_id'));
          const losingReset = service(candidate.database).submit(body(b.token), new Headers());
          await candidate.entered.promise;
          candidate.release();
          held.release();
          await issuingFirst;
          assert.equal((await losingReset).data.status, 'invalid');
        },
      );
      await t.test(
        'sign-in and protected renewal serialize on account locks on both sides of reset',
        async () => {
          const a = await actor();
          const held = pausedDatabase((s) => s.includes('SELECT id,email'));
          const reset = service(held.database).submit(body(a.token), new Headers());
          await held.entered.promise;
          const oldLogin = login(a.email, oldPassword, 1),
            renewal = post('session-activity', {}, 1, { Cookie: a.device[0] });
          held.release();
          await reset;
          assert.equal((await oldLogin).status, 401);
          assert.equal((await renewal).status, 401);
          const b = await actor();
          const before = pausedDatabase((s) => s.includes('SELECT id,status FROM auth_user'));
          const signing = new SignInService(before.database, secret, origin).submit(
            { email: b.email, password: oldPassword },
            'signin-first',
          );
          await before.entered.promise;
          const pendingReset = post('password-resets', body(b.token), 1);
          before.release();
          const signed = await signing;
          assert.equal(signed.status, 'signed-in');
          await pendingReset;
          assert.equal(
            (await access(signed.cookies.map((s) => s.split(';')[0]).join('; '))).status,
            401,
          );
          const c = await actor(),
            operation = deferred(),
            release = deferred();
          const activity = sessions.withCurrent(
            new Headers({ cookie: c.device[0] }),
            true,
            async () => {
              operation.resolve();
              await release.promise;
              return 'authorized-before-reset';
            },
          );
          await operation.promise;
          const after = post('password-resets', body(c.token), 1);
          release.resolve();
          assert.equal((await activity).data, 'authorized-before-reset');
          await after;
          assert.equal((await access(c.device[0])).status, 401);
        },
      );
      await t.test(
        'verification/restrictions/cooldowns stay unchanged; no auto-login, expired cookie owner and missing sessions are safe',
        async () => {
          for (const [verified, status] of [
            [false, 'active'],
            [true, 'suspended'],
            [true, 'deactivated'],
          ]) {
            const a = await actor({ verified, status });
            await q(
              'INSERT INTO auth_signin_cooldown(email,"until") VALUES($1,clock_timestamp()+interval \'15 minutes\')',
              [a.email],
            );
            const before = (await q('SELECT * FROM auth_user WHERE id=$1', [a.user.id])).rows[0];
            assert.equal(
              (await service().submit(body(a.token), new Headers())).data.status,
              'reset',
            );
            assert.deepEqual(
              (await q('SELECT * FROM auth_user WHERE id=$1', [a.user.id])).rows[0],
              before,
            );
            assert.equal(
              (await q('SELECT * FROM auth_signin_cooldown WHERE email=$1', [a.email])).rowCount,
              1,
            );
            await q('DELETE FROM auth_signin_cooldown WHERE email=$1', [a.email]);
            const r = await login(a.email, newPassword);
            assert.equal(r.status, verified ? 401 : 200);
            if (!verified) assert.equal((await r.json()).status, 'verification-required');
            assert.equal(r.headers.get('set-cookie'), null);
          }
          const a = await actor();
          await q(
            "UPDATE auth_session SET expires_at=clock_timestamp()-interval '1 second' WHERE user_id=$1",
            [a.user.id],
          );
          const r = await post('password-resets', body(a.token), 0, { Cookie: a.device[0] });
          assert.equal((await r.json()).incomingSessionInvalidated, true);
          assert.ok(r.headers.getSetCookie().length);
          const b = await actor();
          await q('DELETE FROM auth_session WHERE user_id=$1', [b.user.id]);
          const missing = await post('password-resets', body(b.token), 0, { Cookie: b.device[0] });
          assert.equal((await missing.json()).incomingSessionInvalidated, false);
          assert.equal(missing.headers.get('set-cookie'), null);
        },
      );
      await t.test(
        'restriction and cleanup ordered before/after reset never revive sessions or clear restrictions',
        async () => {
          // Restriction commits first while the reset has already resolved the old proof.
          const a = await actor(),
            restrict = await db.pool.connect();
          try {
            await restrict.query('BEGIN');
            await restrict.query("UPDATE auth_user SET status='suspended' WHERE id=$1", [
              a.user.id,
            ]);
            const hint = pausedDatabase((s) => s.includes('SELECT l.email,l.user_id'));
            const reset = service(hint.database).submit(body(a.token), new Headers());
            await hint.entered.promise;
            hint.release();
            await restrict.query('COMMIT');
            assert.equal((await reset).data.status, 'reset');
            assert.equal((await login(a.email, newPassword)).status, 401);
          } finally {
            await restrict.query('ROLLBACK');
            restrict.release();
          }
          // Reset holds the account first; a waiting restriction remains authoritative afterward.
          const b = await actor(),
            resetHeld = pausedDatabase((s) => s.includes('SELECT id,email'));
          const reset = service(resetHeld.database).submit(body(b.token), new Headers());
          await resetHeld.entered.promise;
          const restriction = q("UPDATE auth_user SET status='deactivated' WHERE id=$1", [
            b.user.id,
          ]);
          resetHeld.release();
          await reset;
          await restriction;
          assert.equal((await login(b.email, newPassword)).status, 401);
          // Cleanup deletion holds expired sessions before reset's atomic revocation.
          const c = await actor();
          await q(
            "UPDATE auth_session SET expires_at=clock_timestamp()-interval '1 second' WHERE user_id=$1",
            [c.user.id],
          );
          await q('TRUNCATE auth_session_cleanup_run');
          const cleanupHeld = pausedDatabase((s) => s.includes('DELETE FROM auth_session AS s'));
          const cleaning = runSessionCleanup(cleanupHeld.database, { log: () => {} });
          await cleanupHeld.entered.promise;
          const pendingReset = post('password-resets', body(c.token), 1);
          cleanupHeld.release();
          await cleaning;
          assert.equal((await (await pendingReset).json()).status, 'reset');
          assert.equal((await access(c.device[0])).status, 401);
          // Reset holds revoked/expired session rows: cleanup defers safely and retries after commit.
          const d = await actor();
          await q(
            "UPDATE auth_session SET expires_at=clock_timestamp()-interval '1 second' WHERE user_id=$1",
            [d.user.id],
          );
          await q('TRUNCATE auth_session_cleanup_run');
          const revokeHeld = pausedDatabase((s) =>
            s.startsWith('UPDATE auth_session SET revoked_at='),
          );
          // Recovery's session contract must use the same scheduled client.
          const revoking = service(revokeHeld.database).submit(body(d.token), new Headers());
          await revokeHeld.entered.promise;
          await assert.rejects(runSessionCleanup(db, { log: () => {} }));
          revokeHeld.release();
          assert.equal((await revoking).data.status, 'reset');
          await runSessionCleanup(db, { log: () => {} });
          assert.equal((await access(d.device[0])).status, 401);
        },
      );
      await t.test(
        'canonical credential index and all-session query plans reviewed against representative unrelated rows',
        async () => {
          const a = await actor();
          const b = await actor({ sessionCount: 0 });
          await q(
            `INSERT INTO auth_session(id,token,user_id,expires_at)
            SELECT 'representative-'||i,'representative-token-'||i,$1,clock_timestamp()+interval '30 days' FROM generate_series(1,10000) i`,
            [b.user.id],
          );
          await q('ANALYZE auth_session; ANALYZE auth_account');
          const client = await db.pool.connect();
          try {
            await client.query('BEGIN');
            const credential = (
              await client.query(
                "EXPLAIN (ANALYZE, FORMAT JSON) SELECT id FROM auth_account WHERE provider_id='credential' AND account_id=$1 AND user_id=$1",
                [a.user.id],
              )
            ).rows[0]['QUERY PLAN'][0];
            const revocation = (
              await client.query(
                'EXPLAIN (ANALYZE, FORMAT JSON) UPDATE auth_session SET revoked_at=clock_timestamp() WHERE user_id=$1',
                [a.user.id],
              )
            ).rows[0]['QUERY PLAN'][0];
            assert.equal(revocation.Plan.Plans[0]['Actual Rows'], 2);
            // Planner access paths may improve; only the owner's sessions may change.
            assert.equal(
              (
                await client.query(
                  'SELECT count(*)::int AS count FROM auth_session WHERE user_id=$1 AND revoked_at IS NOT NULL',
                  [b.user.id],
                )
              ).rows[0].count,
              0,
            );
            t.diagnostic(
              `Representative 10k unrelated rows: credential ${credential['Execution Time']} ms; atomic target-session update ${revocation['Execution Time']} ms (${revocation.Plan.Plans[0]['Node Type']}).`,
            );
          } finally {
            await client.query('ROLLBACK');
            client.release();
          }
        },
      );
    } finally {
      for (const app of apps) await app.close();
      await db.close();
      await admin.pool.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.close();
      for (const key of keys)
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
    }
  },
);
