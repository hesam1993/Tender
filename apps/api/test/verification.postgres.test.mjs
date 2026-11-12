import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { createDatabase } from '@tender/database';
import { EmailVerificationService } from '../dist/auth/email-verification.service.js';
import { digestEmailLinkToken } from '../dist/auth/email-link-token.js';
import { lockAuthEmail } from '../dist/auth/auth-locks.js';

test(
  'verification account isolation, expiry, concurrency, replacement and rollback',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const schema = `verify_test_${randomUUID().replaceAll('-', '')}`;
    const admin = createDatabase(process.env.TEST_DATABASE_URL);
    await admin.pool.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL);
    url.searchParams.set('options', `-csearch_path=${schema}`);
    url.searchParams.set('application_name', schema);
    const database = createDatabase(url.toString());
    const service = new EmailVerificationService(database);
    const query = (sql, args) => database.pool.query(sql, args);
    async function account(id) {
      await query('INSERT INTO auth_user (id,name,email) VALUES ($1,$1,$2)', [
        id,
        `${id}@example.test`,
      ]);
    }
    async function link(id, purpose = 'verification', email = `${id}@example.test`) {
      const token = randomBytes(32).toString('base64url');
      await query(
        `INSERT INTO auth_email_link (email,purpose,token_hash,user_id,expires_at)
      VALUES ($1,$2,$3,$4,clock_timestamp()+interval '24 hours')
      ON CONFLICT (email,purpose) DO UPDATE SET token_hash=EXCLUDED.token_hash, expires_at=EXCLUDED.expires_at`,
        [email, purpose, digestEmailLinkToken(token), id],
      );
      return token;
    }
    async function verified(id) {
      return (await query('SELECT email_verified FROM auth_user WHERE id=$1', [id])).rows[0]
        .email_verified;
    }
    try {
      const sql = await readFile(
        new URL('../../../packages/database/migrations/0000_rainy_psynapse.sql', import.meta.url),
        'utf8',
      );
      await query(sql.replaceAll('"public".', `"${schema}".`));
      await t.test(
        'a valid link verifies its bound account only and never creates a session',
        async () => {
          await account('owner');
          await account('other');
          assert.equal(await service.verify(await link('owner')), true);
          assert.equal(await verified('owner'), true);
          assert.equal(await verified('other'), false);
          assert.equal((await query('SELECT * FROM auth_session')).rowCount, 0);
        },
      );
      await t.test('a reset token cannot verify or consume a verification link', async () => {
        await account('purpose');
        const verifyToken = await link('purpose');
        const resetToken = await link('purpose', 'password-reset');
        assert.equal(await service.verify(resetToken), false);
        assert.equal(await verified('purpose'), false);
        assert.equal(
          (await query("SELECT * FROM auth_email_link WHERE email='purpose@example.test'"))
            .rowCount,
          2,
        );
        assert.equal(await service.verify(verifyToken), true);
        assert.equal(
          (await query("SELECT * FROM auth_email_link WHERE purpose='password-reset'")).rowCount,
          1,
        );
      });
      await t.test('a mismatched address/account binding is rejected', async () => {
        await account('binding');
        const token = await link('binding', 'verification', 'someone-else@example.test');
        assert.equal(await service.verify(token), false);
        assert.equal(await verified('binding'), false);
      });
      await t.test('expired links and repeated use never grant verification', async () => {
        await account('expiry');
        const expired = await link('expiry');
        await query(
          "UPDATE auth_email_link SET expires_at=clock_timestamp() WHERE user_id='expiry'",
        );
        assert.equal(await service.verify(expired), false);
        assert.equal(await verified('expiry'), false);
        const current = await link('expiry');
        assert.equal(await service.verify(current), true);
        const snapshot = (await query("SELECT updated_at FROM auth_user WHERE id='expiry'")).rows[0]
          .updated_at;
        assert.equal(await service.verify(current), false);
        assert.deepEqual(
          (await query("SELECT updated_at FROM auth_user WHERE id='expiry'")).rows[0].updated_at,
          snapshot,
        );
      });
      await t.test('concurrent consumers perform exactly one successful transition', async () => {
        await account('concurrent');
        const token = await link('concurrent');
        const results = await Promise.all(Array.from({ length: 8 }, () => service.verify(token)));
        assert.equal(results.filter(Boolean).length, 1);
        assert.equal(await verified('concurrent'), true);
      });
      await t.test('a newer link that wins issuance invalidates a waiting consumer', async () => {
        await account('replacement');
        const old = await link('replacement');
        const blocker = await database.pool.connect();
        let pending;
        const current = randomBytes(32).toString('base64url');
        try {
          await blocker.query('BEGIN');
          await lockAuthEmail(blocker, 'replacement@example.test');
          pending = service.verify(old);
          let waiting = false;
          for (let i = 0; i < 100 && !waiting; i++) {
            waiting =
              (
                await query(
                  "SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event='advisory'",
                  [schema],
                )
              ).rowCount > 0;
            if (!waiting) await delay(20);
          }
          assert.equal(waiting, true, 'consumer should wait on issuance lock');
          await blocker.query(
            "UPDATE auth_email_link SET token_hash=$1 WHERE email='replacement@example.test'",
            [digestEmailLinkToken(current)],
          );
          await blocker.query('COMMIT');
        } finally {
          await blocker.query('ROLLBACK');
          blocker.release();
        }
        assert.equal(await pending, false);
        assert.equal(await verified('replacement'), false);
        assert.equal(await service.verify(current), true);
      });
      await t.test(
        'failed account update rolls token consumption back for safe retry',
        async () => {
          await account('rollback');
          const token = await link('rollback');
          await query(`CREATE FUNCTION fail_verification() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected failure'; END $$;
        CREATE TRIGGER fail_verification BEFORE UPDATE ON auth_user FOR EACH ROW EXECUTE FUNCTION fail_verification()`);
          await assert.rejects(service.verify(token));
          assert.equal(await verified('rollback'), false);
          assert.equal(
            (
              await query('SELECT * FROM auth_email_link WHERE token_hash=$1', [
                digestEmailLinkToken(token),
              ])
            ).rowCount,
            1,
          );
          await query('DROP TRIGGER fail_verification ON auth_user');
          assert.equal(await service.verify(token), true);
        },
      );
    } finally {
      await database.close();
      await admin.pool.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.close();
    }
  },
);
