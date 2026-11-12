import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createDatabase } from '@tender/database';
import { createAuthMailDelivery } from '../dist/auth-mail-transport.js';
import { deliverAuthMail } from '../dist/auth-mail.js';

test(
  'development console uses the durable outbox, retries the same link and leaves verification required',
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const schema = `console_test_${randomUUID().replaceAll('-', '')}`;
    const admin = createDatabase(process.env.TEST_DATABASE_URL);
    await admin.pool.query(`CREATE SCHEMA ${schema}`);
    const connection = new URL(process.env.TEST_DATABASE_URL);
    connection.searchParams.set('options', `-csearch_path=${schema}`);
    const database = createDatabase(connection.toString());
    const output = [];
    let fail = true;
    const delivery = createAuthMailDelivery(
      { NODE_ENV: 'development', AUTH_MAIL_TRANSPORT: 'console' },
      (line) => {
        if (fail) throw new Error('test output unavailable');
        output.push(line);
      },
    );
    try {
      const sql = await readFile(
        new URL('../../../packages/database/migrations/0000_rainy_psynapse.sql', import.meta.url),
        'utf8',
      );
      await database.pool.query(sql.replaceAll('"public".', `"${schema}".`));
      const token = randomBytes(32).toString('base64url');
      const hash = createHash('sha256').update(token).digest('hex');
      const url = `http://127.0.0.1:3000/verify-email#${token}`;
      await database.pool.query(
        "INSERT INTO auth_user (id,name,email) VALUES ('console-user','','console@example.test')",
      );
      await database.pool.query(
        "INSERT INTO auth_email_link (email,purpose,token_hash,user_id,expires_at) VALUES ('console@example.test','verification',$1,'console-user',clock_timestamp()+interval '24 hours')",
        [hash],
      );
      await database.pool.query(
        "INSERT INTO auth_mail_outbox (id,recipient,url,token_hash,expires_at) VALUES ('console-mail','console@example.test',$1,$2,clock_timestamp()+interval '24 hours')",
        [url, hash],
      );
      await deliverAuthMail(database, delivery.transport, delivery.from);
      const failed = (await database.pool.query('SELECT * FROM auth_mail_outbox')).rows[0];
      assert.equal(failed.sent_at, null);
      assert.equal(failed.attempts, 1);
      assert.equal(failed.url, url);
      assert.equal(output.length, 0);
      fail = false;
      await database.pool.query(
        "UPDATE auth_mail_outbox SET available_at=clock_timestamp()-interval '1 second'",
      );
      await deliverAuthMail(database, delivery.transport, delivery.from);
      assert.equal(output.length, 1);
      assert.ok(output[0].includes(url));
      const sent = (await database.pool.query('SELECT * FROM auth_mail_outbox')).rows[0];
      assert.ok(sent.sent_at);
      assert.equal(sent.url, null);
      assert.equal(sent.attempts, 1);
      assert.equal(
        (await database.pool.query('SELECT * FROM auth_email_link')).rows[0].token_hash,
        hash,
      );
      assert.equal(
        (await database.pool.query('SELECT email_verified FROM auth_user')).rows[0].email_verified,
        false,
      );
      assert.equal((await database.pool.query('SELECT * FROM auth_session')).rowCount, 0);
      await deliverAuthMail(database, delivery.transport, delivery.from);
      assert.equal(output.length, 1, 'completed console jobs must not print again');
    } finally {
      delivery.transport.close();
      await database.close();
      await admin.pool.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.close();
    }
  },
);
