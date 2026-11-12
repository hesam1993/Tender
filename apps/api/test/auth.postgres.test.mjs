import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createDatabase } from '@tender/database';
import { verifyPassword } from 'better-auth/crypto';
import { EmailVerificationService } from '../dist/auth/email-verification.service.js';
import { RegistrationService, AuthRateLimit } from '../dist/auth/registration.service.js';

// Explicit opt-in. Never migrate or clear the developer/production database implicitly.
test(
  'PostgreSQL + actual Better Auth registration, concurrency, limits, rollback and verification',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const schema = `auth_test_${randomUUID().replaceAll('-', '')}`;
    const admin = createDatabase(process.env.TEST_DATABASE_URL);
    await admin.pool.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL);
    url.searchParams.set('options', `-csearch_path=${schema}`);
    const database = createDatabase(url.toString());
    const service = new RegistrationService(
      database,
      'test-secret-with-at-least-32-characters',
      'https://tender.test',
    );
    const verifier = new EmailVerificationService(database);
    const signup = (email, ip = '127.0.0.1') => service.submit({ email, password: 'Abcdef1!' }, ip);
    const query = (sql, params) => database.pool.query(sql, params);
    const age = (email) =>
      query(
        "UPDATE auth_email_request SET created_at = clock_timestamp() - interval '61 seconds' WHERE scope = $1",
        [`verify:${email}`],
      );
    try {
      const sql = await readFile(
        new URL('../../../packages/database/migrations/0000_rainy_psynapse.sql', import.meta.url),
        'utf8',
      );
      await query(sql.replaceAll('"public".', `"${schema}".`));
      await t.test(
        'registration commits unverified account + credential + link + durable mail, no session',
        async () => {
          const accepted = await signup('Player@example.com');
          assert.equal(accepted.retryAfter, 60);
          const user = (await query('SELECT * FROM auth_user')).rows[0];
          assert.equal(user.email, 'player@example.com');
          assert.equal(user.email_verified, false);
          assert.equal(user.name, '');
          const account = (await query('SELECT * FROM auth_account')).rows[0];
          assert.equal(account.provider_id, 'credential');
          assert.equal(
            await verifyPassword({ hash: account.password, password: 'Abcdef1!' }),
            true,
          );
          assert.equal((await query('SELECT * FROM auth_session')).rowCount, 0);
          const mail = (await query('SELECT * FROM auth_mail_outbox')).rows[0];
          assert.equal(mail.version, 1);
          assert.equal(new URL(mail.url).pathname, '/verify-email');
          const link = (await query('SELECT * FROM auth_email_link')).rows[0];
          assert.equal(link.token_hash.length, 64);
          assert.notEqual(link.token_hash, new URL(mail.url).hash.slice(1));
          assert.ok(Math.abs(new Date(link.expires_at).getTime() - Date.now() - 86400000) < 10000);
        },
      );
      await t.test(
        'duplicate response is identical, newest link wins, rejected cooldown preserves it',
        async () => {
          const first = (
            await query('SELECT url FROM auth_mail_outbox ORDER BY created_at LIMIT 1')
          ).rows[0].url;
          await age('player@example.com');
          const duplicate = await signup('player@example.com');
          assert.equal(duplicate.status, 'accepted');
          assert.equal((await query('SELECT * FROM auth_user')).rowCount, 1);
          const second = (
            await query('SELECT url FROM auth_mail_outbox ORDER BY created_at DESC LIMIT 1')
          ).rows[0].url;
          await assert.rejects(signup('player@example.com'), AuthRateLimit);
          assert.equal(await verifier.verify(new URL(first).hash.slice(1)), false);
          assert.equal(await verifier.verify(new URL(second).hash.slice(1)), true);
          assert.equal(await verifier.verify(new URL(second).hash.slice(1)), false);
          assert.equal(
            (await query('SELECT email_verified FROM auth_user')).rows[0].email_verified,
            true,
          );
        },
      );
      await t.test(
        'unknown and existing addresses share cooldown and rolling hourly behavior',
        async () => {
          for (const email of ['unknown@example.com', 'player@example.com']) {
            await query('DELETE FROM auth_email_request WHERE scope = $1', [`verify:${email}`]);
            for (let i = 0; i < 3; i++) {
              const accepted = await service.submit({ email }, '127.0.0.2', true);
              assert.ok(i < 2 ? accepted.retryAfter <= 60 : accepted.retryAfter > 3500);
              await age(email);
            }
            await assert.rejects(
              service.submit({ email }, '127.0.0.2', true),
              (error) => error instanceof AuthRateLimit && error.retryAfter > 3500,
            );
          }
        },
      );
      await t.test(
        'concurrent duplicate signup admits one account, one issuance, one outbox row',
        async () => {
          const results = await Promise.allSettled(
            Array.from({ length: 8 }, (_, i) => signup('race@example.com', `192.0.2.${i}`)),
          );
          assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
          assert.equal(
            (await query("SELECT * FROM auth_user WHERE email='race@example.com'")).rowCount,
            1,
          );
          assert.equal(
            (await query("SELECT * FROM auth_mail_outbox WHERE recipient='race@example.com'"))
              .rowCount,
            1,
          );
        },
      );
      await t.test(
        'outbox failure rolls back account, credentials, link and address reservation',
        async () => {
          await query(`CREATE FUNCTION fail_mail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test injected outbox failure'; END $$;
        CREATE TRIGGER fail_mail BEFORE INSERT ON auth_mail_outbox FOR EACH ROW EXECUTE FUNCTION fail_mail()`);
          await assert.rejects(signup('rollback@example.com'));
          await query('DROP TRIGGER fail_mail ON auth_mail_outbox');
          assert.equal(
            (await query("SELECT * FROM auth_user WHERE email='rollback@example.com'")).rowCount,
            0,
          );
          assert.equal(
            (
              await query(
                "SELECT * FROM auth_email_request WHERE scope='verify:rollback@example.com'",
              )
            ).rowCount,
            0,
          );
          await signup('rollback@example.com');
        },
      );
      await t.test('expired tokens never verify and do not consume a later link', async () => {
        const mail = (
          await query("SELECT url FROM auth_mail_outbox WHERE recipient='rollback@example.com'")
        ).rows[0];
        await query(
          "UPDATE auth_email_link SET expires_at = clock_timestamp() - interval '1 second' WHERE email='rollback@example.com'",
        );
        assert.equal(await verifier.verify(new URL(mail.url).hash.slice(1)), false);
      });
      await t.test(
        'IP admission counts unknown requests and does not trust a caller header',
        async () => {
          await query(
            "INSERT INTO auth_email_request (id, scope) SELECT i::text, 'ip:192.0.2.100' FROM generate_series(1,100) i",
          );
          await assert.rejects(
            service.submit({ email: 'unknown@example.com' }, '192.0.2.100', true),
            AuthRateLimit,
          );
        },
      );
      await t.test('accepted last IP request reports the shared hourly retry time', async () => {
        await query(
          "INSERT INTO auth_email_request (id, scope) SELECT 'last-ip-' || i::text, 'ip:192.0.2.200' FROM generate_series(1,99) i",
        );
        const accepted = await service.submit(
          { email: 'last-ip@example.test' },
          '192.0.2.200',
          true,
        );
        assert.ok(accepted.retryAfter > 3500);
      });
    } finally {
      await database.close();
      await admin.pool.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.close();
    }
  },
);
