import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createDatabase } from '@tender/database';
import { authAccepted, authAccountAccessGuidance } from '@tender/contracts';
import { createApplication } from '../dist/application.js';
import { deliverAuthMail } from '../../worker/dist/auth-mail.js';
import { createAuthMailDelivery } from '../../worker/dist/auth-mail-transport.js';

test(
  'real HTTP signup durably reaches the worker console, recovers from delivery failure and keeps public guidance generic',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const schema = `registration_http_${randomUUID().replaceAll('-', '')}`;
    const admin = createDatabase(process.env.TEST_DATABASE_URL);
    await admin.pool.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL);
    url.searchParams.set('options', `-csearch_path=${schema}`);
    const database = createDatabase(url.toString());
    const keys = [
      'DATABASE_URL',
      'BETTER_AUTH_SECRET',
      'PUBLIC_APP_ORIGIN',
      'NODE_ENV',
      'TRUSTED_PROXY_IPS',
    ];
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    Object.assign(process.env, {
      DATABASE_URL: url.toString(),
      BETTER_AUTH_SECRET: 'http-test-secret-at-least-32-characters',
      PUBLIC_APP_ORIGIN: 'https://tender.test',
      NODE_ENV: 'test',
      TRUSTED_PROXY_IPS: '',
    });
    let app;
    try {
      const migration = await readFile(
        new URL('../../../packages/database/migrations/0000_rainy_psynapse.sql', import.meta.url),
        'utf8',
      );
      await database.pool.query(migration.replaceAll('"public".', `"${schema}".`));
      app = await createApplication({ logger: false });
      await app.listen(0, '127.0.0.1');
      const base = await app.getUrl();
      const headers = {
        'Content-Type': 'application/json',
        Origin: 'https://tender.test',
        'X-Forwarded-For': '203.0.113.45',
      };
      const post = (path, body, requestHeaders = headers) =>
        fetch(base + '/api/v1/auth/' + path, {
          method: 'POST',
          headers: requestHeaders,
          body: JSON.stringify(body),
        });
      const signup = (email) => post('sign-up', { email, password: 'Abcdef1!' });
      const consoleOutput = [];
      const delivery = createAuthMailDelivery(
        { NODE_ENV: 'development', AUTH_MAIL_TRANSPORT: 'console' },
        (line) => consoleOutput.push(line),
      );

      await t.test(
        'invalid or cross-origin credentials create no account through actual middleware',
        async () => {
          const invalid = await post('sign-up', { email: 'bad', password: 'short' });
          assert.equal(invalid.status, 400);
          assert.ok((await invalid.json()).fields.password);
          const forbidden = await post(
            'sign-up',
            { email: 'rejected@example.test', password: 'Abcdef1!' },
            { ...headers, Origin: 'https://untrusted.test' },
          );
          assert.equal(forbidden.status, 403);
          assert.equal((await database.pool.query('SELECT * FROM auth_user')).rowCount, 0);
        },
      );
      await t.test(
        'HTTP admission creates one unverified account, credential, link and versioned outbox with no session/cookie',
        async () => {
          const result = await signup('player@example.test');
          assert.equal(result.status, 202);
          assert.equal(result.headers.get('cache-control'), 'no-store');
          assert.equal(result.headers.get('set-cookie'), null);
          assert.deepEqual(await result.json(), { ...authAccepted, retryAfter: 60 });
          assert.equal((await database.pool.query('SELECT * FROM auth_user')).rowCount, 1);
          assert.equal(
            (await database.pool.query('SELECT email_verified FROM auth_user')).rows[0]
              .email_verified,
            false,
          );
          assert.equal((await database.pool.query('SELECT * FROM auth_account')).rowCount, 1);
          assert.equal((await database.pool.query('SELECT * FROM auth_email_link')).rowCount, 1);
          const job = (await database.pool.query('SELECT * FROM auth_mail_outbox')).rows[0];
          assert.equal(job.version, 1);
          assert.equal(job.sent_at, null);
          assert.equal((await database.pool.query('SELECT * FROM auth_session')).rowCount, 0);
          assert.equal(
            (
              await database.pool.query(
                "SELECT * FROM auth_email_request WHERE scope='ip:203.0.113.45'",
              )
            ).rowCount,
            0,
            'untrusted forwarded header must not control IP admission',
          );
        },
      );
      await t.test(
        'worker consumes the actual committed signup job once and prints its existing verification link',
        async () => {
          const initial = (await database.pool.query('SELECT * FROM auth_mail_outbox')).rows[0];
          assert.equal(await deliverAuthMail(database, delivery.transport, delivery.from), true);
          assert.equal(consoleOutput.length, 1);
          assert.ok(consoleOutput[0].includes(initial.url));
          assert.equal(
            (await database.pool.query('SELECT * FROM auth_email_link')).rows[0].token_hash,
            initial.token_hash,
          );
          assert.equal(
            (await database.pool.query('SELECT * FROM auth_mail_outbox')).rows[0].url,
            null,
          );
          await deliverAuthMail(database, delivery.transport, delivery.from);
          assert.equal(consoleOutput.length, 1);
        },
      );
      await t.test(
        'existing and unknown signup responses retain identical guidance without duplicate accounts',
        async () => {
          await database.pool.query(
            "UPDATE auth_email_request SET created_at=clock_timestamp()-interval '61 seconds' WHERE scope='verify:player@example.test'",
          );
          const existing = await signup('player@example.test');
          const unknown = await signup('new-player@example.test');
          assert.equal(existing.status, 202);
          assert.equal(unknown.status, 202);
          assert.deepEqual(await existing.json(), await unknown.json());
          assert.equal(
            (await database.pool.query("SELECT * FROM auth_user WHERE email='player@example.test'"))
              .rowCount,
            1,
          );
          assert.equal((await database.pool.query('SELECT * FROM auth_user')).rowCount, 2);
          assert.ok(authAccountAccessGuidance.includes('هنوز در دسترس نیستند'));
        },
      );
      await t.test(
        'a transport failure preserves a new signup and a later minimum request path recovers it',
        async () => {
          // Drain other accounts first so this new job is the next attempted delivery.
          while (await deliverAuthMail(database, delivery.transport, delivery.from)) {
            // Process the finite set of earlier committed jobs before the failure case.
          }
          await signup('failure@example.test');
          const issued = (
            await database.pool.query(
              "SELECT * FROM auth_mail_outbox WHERE recipient='failure@example.test'",
            )
          ).rows[0];
          const previousError = console.error;
          console.error = () => {};
          try {
            await deliverAuthMail(
              database,
              {
                sendMail: async () => {
                  throw new Error('test transport unavailable');
                },
              },
              delivery.from,
            );
          } finally {
            console.error = previousError;
          }
          const failed = (
            await database.pool.query('SELECT * FROM auth_mail_outbox WHERE id=$1', [issued.id])
          ).rows[0];
          assert.equal(failed.attempts, 1);
          assert.equal(failed.sent_at, null);
          assert.equal(
            (
              await database.pool.query(
                "SELECT email_verified FROM auth_user WHERE email='failure@example.test'",
              )
            ).rows[0].email_verified,
            false,
          );
          const limited = await post('verification-requests', { email: 'failure@example.test' });
          assert.equal(limited.status, 429);
          assert.equal(
            (
              await database.pool.query(
                "SELECT token_hash FROM auth_email_link WHERE email='failure@example.test'",
              )
            ).rows[0].token_hash,
            issued.token_hash,
          );
          await database.pool.query(
            "UPDATE auth_email_request SET created_at=clock_timestamp()-interval '61 seconds' WHERE scope='verify:failure@example.test'",
          );
          const recovery = await post('verification-requests', { email: 'failure@example.test' });
          assert.equal(recovery.status, 202);
          const replacement = (
            await database.pool.query(
              "SELECT * FROM auth_mail_outbox WHERE recipient='failure@example.test' ORDER BY created_at DESC LIMIT 1",
            )
          ).rows[0];
          assert.notEqual(replacement.token_hash, issued.token_hash);
          assert.equal(await deliverAuthMail(database, delivery.transport, delivery.from), true);
          assert.ok(consoleOutput.at(-1).includes(replacement.url));
          assert.equal((await database.pool.query('SELECT * FROM auth_session')).rowCount, 0);
        },
      );
      delivery.transport.close();
    } finally {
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
