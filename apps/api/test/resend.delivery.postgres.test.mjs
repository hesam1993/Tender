import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createDatabase } from '@tender/database';
import { createApplication } from '../dist/application.js';
import { deliverAuthMail } from '../../worker/dist/auth-mail.js';
import { createAuthMailDelivery } from '../../worker/dist/auth-mail-transport.js';

test(
  'real resend admission, verified-account preservation and recovery across API instances',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const schema = `resend_http_${randomUUID().replaceAll('-', '')}`;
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
    Object.assign(process.env, {
      DATABASE_URL: url.toString(),
      BETTER_AUTH_SECRET: 'resend-test-secret-at-least-thirty-two-characters',
      PUBLIC_APP_ORIGIN: 'https://tender.test',
      NODE_ENV: 'test',
      TRUSTED_PROXY_IPS: '',
    });
    const apps = [];
    const output = [];
    const delivery = createAuthMailDelivery(
      { NODE_ENV: 'development', AUTH_MAIL_TRANSPORT: 'console' },
      (line) => output.push(line),
    );
    try {
      const migration = await readFile(
        new URL('../../../packages/database/migrations/0000_rainy_psynapse.sql', import.meta.url),
        'utf8',
      );
      await query(migration.replaceAll('"public".', `"${schema}".`));
      for (let i = 0; i < 2; i++) {
        const app = await createApplication({ logger: false });
        await app.listen(0, '127.0.0.1');
        apps.push(app);
      }
      const bases = await Promise.all(apps.map((app) => app.getUrl()));
      const post = (instance, path, body) =>
        fetch(`${bases[instance]}/api/v1/auth/${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: 'https://tender.test' },
          body: JSON.stringify(body),
        });
      const request = (email, instance = 0) => post(instance, 'verification-requests', { email });
      const signup = async (email) => {
        const res = await post(0, 'sign-up', { email, password: 'Abcdef1!' });
        assert.equal(res.status, 202);
      };
      const age = async (email) => {
        await query(
          "UPDATE auth_email_request SET created_at=clock_timestamp()-interval '61 seconds' WHERE scope=$1",
          [`verify:${email}`],
        );
      };
      async function deliverFor(email) {
        const previous = output.length;
        while (await deliverAuthMail(database, delivery.transport, delivery.from)) {
          /* Drain the finite eligible set of actual persisted jobs. */
        }
        const message = output.slice(previous).find((line) => line.includes(`To: ${email}\n`));
        assert.ok(message);
        return message.match(/verify-email#([A-Za-z0-9_-]{43})/)[1];
      }
      await t.test(
        'normalized cooldown is shared across independently booted API instances and unknown addresses',
        async () => {
          await signup('known@example.test');
          assert.equal((await request('unknown@example.test')).status, 202);
          const original = (
            await query("SELECT * FROM auth_email_link WHERE email='known@example.test'")
          ).rows[0];
          const a = await request(' KNOWN@EXAMPLE.TEST ', 1);
          const b = await request(' UNKNOWN@EXAMPLE.TEST ', 1);
          assert.equal(a.status, 429);
          assert.equal(b.status, 429);
          const x = await a.json();
          const y = await b.json();
          assert.equal(x.message, y.message);
          assert.ok(x.retryAfter > 0 && x.retryAfter <= 60);
          assert.ok(y.retryAfter > 0 && y.retryAfter <= 60);
          assert.equal(
            (await query("SELECT token_hash FROM auth_email_link WHERE email='known@example.test'"))
              .rows[0].token_hash,
            original.token_hash,
          );
          assert.equal((await query('SELECT * FROM auth_mail_outbox')).rowCount, 1);
        },
      );
      await t.test(
        'verified and unknown requests remain generic without downgrading, duplicating or mailing a verified account',
        async () => {
          const token = await deliverFor('known@example.test');
          const verify = await post(0, 'verify-email', { token });
          assert.deepEqual(await verify.json(), { verified: true });
          const account = (await query("SELECT * FROM auth_user WHERE email='known@example.test'"))
            .rows[0];
          const credentials = (await query('SELECT * FROM auth_account')).rows;
          const jobs = (await query('SELECT * FROM auth_mail_outbox')).rows;
          const printed = output.length;
          await age('known@example.test');
          await age('unknown@example.test');
          const known = await request('known@example.test', 1);
          const unknown = await request('unknown@example.test');
          assert.equal(known.status, 202);
          assert.equal(unknown.status, 202);
          assert.deepEqual(await known.json(), await unknown.json());
          assert.equal(known.headers.get('set-cookie'), null);
          assert.deepEqual(
            (await query("SELECT * FROM auth_user WHERE email='known@example.test'")).rows[0],
            account,
          );
          assert.deepEqual((await query('SELECT * FROM auth_account')).rows, credentials);
          assert.deepEqual((await query('SELECT * FROM auth_mail_outbox')).rows, jobs);
          assert.equal((await query('SELECT * FROM auth_user')).rowCount, 1);
          assert.equal((await query('SELECT * FROM auth_email_link')).rowCount, 0);
          assert.equal(await deliverAuthMail(database, delivery.transport, delivery.from), false);
          assert.equal(output.length, printed);
          assert.equal((await query('SELECT * FROM auth_session')).rowCount, 0);
        },
      );
      await t.test(
        'verified and unknown addresses have equivalent rolling-hour admission behavior',
        async () => {
          for (const email of ['known@example.test', 'unknown@example.test']) {
            await age(email);
            const third = await request(email, 1);
            assert.equal(third.status, 202);
            assert.ok((await third.json()).retryAfter > 3500);
            await age(email);
            const limited = await request(email);
            assert.equal(limited.status, 429);
            assert.ok(Number(limited.headers.get('retry-after')) > 3500);
          }
          assert.equal((await query('SELECT * FROM auth_email_link')).rowCount, 0);
        },
      );
      await t.test(
        'failed delivery and failed reissuance keep the current link usable and permit later recovery',
        async () => {
          await signup('retry@example.test');
          const original = (
            await query("SELECT * FROM auth_mail_outbox WHERE recipient='retry@example.test'")
          ).rows[0];
          const fail = {
            sendMail: async () => {
              throw new Error('synthetic transport failure');
            },
          };
          const previousError = console.error;
          console.error = () => {};
          try {
            await deliverAuthMail(database, fail, delivery.from);
            await query(
              "UPDATE auth_mail_outbox SET available_at=clock_timestamp()-interval '1 second' WHERE id=$1",
              [original.id],
            );
            await deliverAuthMail(database, fail, delivery.from);
          } finally {
            console.error = previousError;
          }
          assert.equal(
            (await query('SELECT attempts FROM auth_mail_outbox WHERE id=$1', [original.id]))
              .rows[0].attempts,
            2,
          );
          assert.equal(
            (
              await query(
                "SELECT * FROM auth_email_request WHERE scope='verify:retry@example.test'",
              )
            ).rowCount,
            1,
          );
          assert.equal(
            (await query("SELECT token_hash FROM auth_email_link WHERE email='retry@example.test'"))
              .rows[0].token_hash,
            original.token_hash,
          );
          assert.equal((await request('retry@example.test', 1)).status, 429);
          await age('retry@example.test');
          await query(`CREATE FUNCTION fail_resend_job() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic outbox failure'; END $$;
        CREATE TRIGGER fail_resend_job BEFORE INSERT ON auth_mail_outbox FOR EACH ROW EXECUTE FUNCTION fail_resend_job()`);
          let failed;
          console.error = () => {};
          try {
            failed = await request('retry@example.test', 1);
          } finally {
            console.error = previousError;
          }
          assert.equal(failed.status, 503);
          await query('DROP TRIGGER fail_resend_job ON auth_mail_outbox');
          assert.equal(
            (await query("SELECT token_hash FROM auth_email_link WHERE email='retry@example.test'"))
              .rows[0].token_hash,
            original.token_hash,
          );
          assert.equal(
            (
              await query(
                "SELECT * FROM auth_email_request WHERE scope='verify:retry@example.test'",
              )
            ).rowCount,
            1,
          );
          assert.equal(
            (await query("SELECT * FROM auth_mail_outbox WHERE recipient='retry@example.test'"))
              .rowCount,
            1,
          );
          const recovered = await request('retry@example.test');
          assert.equal(recovered.status, 202);
          const replacement = (
            await query(
              "SELECT * FROM auth_mail_outbox WHERE recipient='retry@example.test' ORDER BY created_at DESC LIMIT 1",
            )
          ).rows[0];
          assert.notEqual(replacement.token_hash, original.token_hash);
          const current = await deliverFor('retry@example.test');
          const old = original.url.split('#')[1];
          assert.deepEqual(await (await post(0, 'verify-email', { token: old })).json(), {
            verified: false,
          });
          assert.deepEqual(await (await post(1, 'verify-email', { token: current })).json(), {
            verified: true,
          });
          assert.equal((await query('SELECT * FROM auth_session')).rowCount, 0);
        },
      );
      await t.test(
        'the combined IP cap is shared across API instances and rejected requests cannot replace a current link',
        async () => {
          await signup('still-valid@example.test');
          const link = (
            await query("SELECT * FROM auth_email_link WHERE email='still-valid@example.test'")
          ).rows[0];
          const ip = (
            await query("SELECT DISTINCT scope FROM auth_email_request WHERE scope LIKE 'ip:%'")
          ).rows[0].scope;
          const count = Number(
            (await query('SELECT count(*) AS count FROM auth_email_request WHERE scope=$1', [ip]))
              .rows[0].count,
          );
          assert.ok(count < 99);
          await query(
            "INSERT INTO auth_email_request (id,scope) SELECT 'ip-fill-' || i::text,$1 FROM generate_series(1,$2) i",
            [ip, 99 - count],
          );
          const last = await request('last-unknown@example.test', 1);
          assert.equal(last.status, 202);
          assert.ok((await last.json()).retryAfter > 3500);
          const known = await request('still-valid@example.test');
          const unknown = await request('another-unknown@example.test', 1);
          assert.equal(known.status, 429);
          assert.equal(unknown.status, 429);
          assert.equal((await known.json()).message, (await unknown.json()).message);
          assert.equal(
            (
              await query(
                "SELECT token_hash FROM auth_email_link WHERE email='still-valid@example.test'",
              )
            ).rows[0].token_hash,
            link.token_hash,
          );
        },
      );
    } finally {
      delivery.transport.close();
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
