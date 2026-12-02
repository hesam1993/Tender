import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { migrateTestSchema } from '../../../scripts/test-migrations.mjs';
import { createDatabase } from '@tender/database';
import { createApplication } from '../dist/application.js';
import { registrationAuth } from '../dist/auth/better-auth.js';
import { digestEmailLinkToken } from '../dist/auth/email-link-token.js';
import { deliverAuthMail } from '../../worker/dist/auth-mail.js';
import { createAuthMailDelivery } from '../../worker/dist/auth-mail-transport.js';

test(
  'real issued verification links work through HTTP without authentication or session switching',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const schema = `verify_http_${randomUUID().replaceAll('-', '')}`;
    const admin = createDatabase(process.env.TEST_DATABASE_URL);
    await admin.pool.query(`CREATE SCHEMA ${schema}`);
    const connection = new URL(process.env.TEST_DATABASE_URL);
    connection.searchParams.set('options', `-csearch_path=${schema}`);
    const database = createDatabase(connection.toString());
    const keys = [
      'DATABASE_URL',
      'BETTER_AUTH_SECRET',
      'PUBLIC_APP_ORIGIN',
      'NODE_ENV',
      'TRUSTED_PROXY_IPS',
    ];
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    const secret = 'verification-http-test-secret-at-least-32-chars';
    const origin = 'https://tender.test';
    Object.assign(process.env, {
      DATABASE_URL: connection.toString(),
      BETTER_AUTH_SECRET: secret,
      PUBLIC_APP_ORIGIN: origin,
      NODE_ENV: 'test',
      TRUSTED_PROXY_IPS: '',
    });
    const output = [];
    const delivery = createAuthMailDelivery(
      { NODE_ENV: 'development', AUTH_MAIL_TRANSPORT: 'console' },
      (line) => output.push(line),
    );
    let app;
    const query = (sql, args) => database.pool.query(sql, args);
    try {
      await migrateTestSchema(database, schema);
      app = await createApplication({ logger: false });
      await app.listen(0, '127.0.0.1');
      const base = await app.getUrl();
      const post = (path, body, cookie) =>
        fetch(`${base}/api/v1/auth/${path}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: origin,
            ...(cookie ? { Cookie: cookie } : {}),
          },
          body: JSON.stringify(body),
        });
      async function signup(email) {
        const response = await post('sign-up', { email, password: 'Abcdef1!' });
        assert.equal(response.status, 202);
        return (await query('SELECT id,email_verified FROM auth_user WHERE email=$1', [email]))
          .rows[0];
      }
      async function issuedToken(email) {
        let message = output.find((line) => line.includes(`To: ${email}\n`));
        while (!message && (await deliverAuthMail(database, delivery.transport, delivery.from)))
          message = output.find((line) => line.includes(`To: ${email}\n`));
        assert.ok(message, 'real worker must consume the committed issuance');
        const token = message.match(
          /https:\/\/tender\.test\/verify-email#([A-Za-z0-9_-]{43})/,
        )?.[1];
        assert.ok(token);
        return token;
      }
      async function assertResult(token, verified, cookie) {
        const response = await post('verify-email', { token }, cookie);
        assert.equal(response.status, 202);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.equal(response.headers.get('set-cookie'), null);
        assert.deepEqual(await response.json(), { verified });
      }
      await t.test(
        'a real worker-issued link remains live on GET and verifies in a cookie-free request',
        async () => {
          await signup('fresh@example.test');
          await signup('unrelated@example.test');
          const token = await issuedToken('fresh@example.test');
          assert.equal((await fetch(`${base}/api/v1/auth/verify-email`)).status, 404);
          assert.equal(
            (
              await query('SELECT * FROM auth_email_link WHERE token_hash=$1', [
                digestEmailLinkToken(token),
              ])
            ).rowCount,
            1,
          );
          await assertResult(token, true);
          const users = (await query('SELECT email,email_verified FROM auth_user ORDER BY email'))
            .rows;
          assert.deepEqual(users, [
            { email: 'fresh@example.test', email_verified: true },
            { email: 'unrelated@example.test', email_verified: false },
          ]);
          assert.equal((await query('SELECT * FROM auth_session')).rowCount, 0);
          const before = (
            await query("SELECT updated_at FROM auth_user WHERE email='fresh@example.test'")
          ).rows[0].updated_at;
          await assertResult(token, false);
          assert.deepEqual(
            (await query("SELECT updated_at FROM auth_user WHERE email='fresh@example.test'"))
              .rows[0].updated_at,
            before,
          );
        },
      );
      await t.test(
        'expired links use the actual minimum request/worker path; superseded links remain invalid',
        async () => {
          await signup('expired@example.test');
          const old = await issuedToken('expired@example.test');
          await query(
            "UPDATE auth_email_link SET expires_at=clock_timestamp()-interval '1 second' WHERE email='expired@example.test'",
          );
          await assertResult(old, false);
          await query(
            "UPDATE auth_email_request SET created_at=clock_timestamp()-interval '61 seconds' WHERE scope='verify:expired@example.test'",
          );
          const recovery = await post('verification-requests', { email: 'expired@example.test' });
          assert.equal(recovery.status, 202);
          const before = output.length;
          while (await deliverAuthMail(database, delivery.transport, delivery.from)) {
            /* Drain the finite eligible committed jobs. */
          }
          const message = output
            .slice(before)
            .find((line) => line.includes('To: expired@example.test\n'));
          assert.ok(message);
          const current = message.match(/verify-email#([A-Za-z0-9_-]{43})/)[1];
          assert.notEqual(current, old);
          await assertResult(old, false);
          await assertResult(current, true);
        },
      );
      await t.test('a reset-purpose token cannot use the verification HTTP endpoint', async () => {
        const user = await signup('purpose-http@example.test');
        const token = randomBytes(32).toString('base64url');
        await query(
          "INSERT INTO auth_email_link (email,purpose,token_hash,user_id,expires_at) VALUES ($1,'password-reset',$2,$3,clock_timestamp()+interval '30 minutes')",
          ['purpose-http@example.test', digestEmailLinkToken(token), user.id],
        );
        await assertResult(token, false);
        assert.equal(
          (await query('SELECT email_verified FROM auth_user WHERE id=$1', [user.id])).rows[0]
            .email_verified,
          false,
        );
        assert.equal(
          (
            await query('SELECT * FROM auth_email_link WHERE token_hash=$1', [
              digestEmailLinkToken(token),
            ])
          ).rowCount,
          1,
        );
      });
      await t.test(
        'verification of another account preserves a real pre-existing library session and credentials',
        async () => {
          const actor = await signup('session-actor@example.test');
          await query('UPDATE auth_user SET email_verified=true WHERE id=$1', [actor.id]);
          const owner = await signup('token-owner@example.test');
          const token = await issuedToken('token-owner@example.test');
          const client = await database.pool.connect();
          try {
            // Use the delivered sign-in boundary; verification must preserve this current actor.
            const auth = registrationAuth(client, secret, origin);
            const signedIn = await post('sign-in', {
              email: 'session-actor@example.test',
              password: 'Abcdef1!',
            });
            assert.equal(signedIn.status, 200);
            const cookies = signedIn.headers.getSetCookie();
            assert.ok(cookies.length > 0);
            const cookie = cookies.map((value) => value.split(';')[0]).join('; ');
            const headers = new Headers({ cookie });
            const before = await auth.api.getSession({
              headers,
              query: { disableCookieCache: true, disableRefresh: true },
            });
            assert.equal(before.user.id, actor.id);
            const sessions = (await query('SELECT * FROM auth_session ORDER BY id')).rows;
            const credentials = (await query('SELECT id,password FROM auth_account ORDER BY id'))
              .rows;
            await assertResult(token, true, cookie);
            const after = await auth.api.getSession({
              headers,
              query: { disableCookieCache: true, disableRefresh: true },
            });
            assert.equal(after.user.id, actor.id);
            const current = await fetch(`${base}/api/v1/auth/current-session`, {
              headers: { Cookie: cookie },
            });
            assert.equal(current.status, 200);
            assert.equal((await current.json()).user.id, actor.id);
            assert.equal(
              (await query('SELECT email_verified FROM auth_user WHERE id=$1', [owner.id])).rows[0]
                .email_verified,
              true,
            );
            assert.deepEqual(
              (await query('SELECT * FROM auth_session ORDER BY id')).rows,
              sessions,
            );
            assert.deepEqual(
              (await query('SELECT id,password FROM auth_account ORDER BY id')).rows,
              credentials,
            );
          } finally {
            client.release();
          }
        },
      );
      await t.test(
        'an HTTP transition failure rolls back and the same link can be retried safely',
        async () => {
          const owner = await signup('http-rollback@example.test');
          const token = await issuedToken('http-rollback@example.test');
          await query(`CREATE FUNCTION reject_verification_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic failure'; END $$;
        CREATE TRIGGER reject_verification_update BEFORE UPDATE ON auth_user FOR EACH ROW EXECUTE FUNCTION reject_verification_update()`);
          const previousError = console.error;
          console.error = () => {};
          let failed;
          try {
            failed = await post('verify-email', { token });
          } finally {
            console.error = previousError;
          }
          assert.equal(failed.status, 503);
          assert.equal(failed.headers.get('set-cookie'), null);
          assert.equal(
            (await query('SELECT email_verified FROM auth_user WHERE id=$1', [owner.id])).rows[0]
              .email_verified,
            false,
          );
          assert.equal(
            (
              await query('SELECT * FROM auth_email_link WHERE token_hash=$1', [
                digestEmailLinkToken(token),
              ])
            ).rowCount,
            1,
          );
          await query('DROP TRIGGER reject_verification_update ON auth_user');
          await assertResult(token, true);
        },
      );
    } finally {
      delivery.transport.close();
      await app?.close();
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
