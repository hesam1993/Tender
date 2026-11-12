import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createDatabase } from '@tender/database';
import { deliverAuthMail } from '../dist/auth-mail.js';

test(
  'PostgreSQL outbox persists retry identity, coordinates workers and skips stale work',
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const schema = `mail_test_${randomUUID().replaceAll('-', '')}`;
    const admin = createDatabase(process.env.TEST_DATABASE_URL);
    await admin.pool.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL);
    url.searchParams.set('options', `-csearch_path=${schema}`);
    const database = createDatabase(url.toString());
    try {
      const sql = await readFile(
        new URL('../../../packages/database/migrations/0000_rainy_psynapse.sql', import.meta.url),
        'utf8',
      );
      await database.pool.query(sql.replaceAll('"public".', `"${schema}".`));
      await database.pool
        .query(`INSERT INTO auth_user (id, name, email) VALUES ('user', '', 'player@example.com');
      INSERT INTO auth_email_link (email,purpose,token_hash,user_id,expires_at) VALUES ('player@example.com','verification','digest','user',clock_timestamp()+interval '24 hours');
      INSERT INTO auth_mail_outbox (id,recipient,url,token_hash,expires_at) VALUES ('mail','player@example.com','https://tender.test/verify-email#same-token','digest',clock_timestamp()+interval '24 hours')`);
      const previous = console.error;
      console.error = () => {};
      try {
        await deliverAuthMail(
          database,
          {
            sendMail: async () => {
              throw new Error('SMTP unavailable');
            },
          },
          'no-reply@tender.test',
        );
      } finally {
        console.error = previous;
      }
      const failed = (await database.pool.query('SELECT * FROM auth_mail_outbox')).rows[0];
      assert.equal(failed.attempts, 1);
      assert.equal(failed.sent_at, null);
      assert.ok(failed.url.endsWith('#same-token'));
      assert.equal((await database.pool.query('SELECT * FROM auth_email_link')).rowCount, 1);
      await deliverAuthMail(
        database,
        { sendMail: async () => assert.fail('backoff must prevent SMTP call') },
        'no-reply@tender.test',
      );
      await database.pool.query(
        "UPDATE auth_mail_outbox SET available_at=clock_timestamp()-interval '1 second'",
      );
      const sent = [];
      const transport = {
        sendMail: async (message) => {
          sent.push(message);
        },
      };
      await Promise.all([
        deliverAuthMail(database, transport, 'no-reply@tender.test'),
        deliverAuthMail(database, transport, 'no-reply@tender.test'),
      ]);
      assert.equal(sent.length, 1);
      assert.equal(sent[0].messageId, '<mail@tender>');
      assert.ok(sent[0].text.includes('#same-token'));
      const delivered = (await database.pool.query('SELECT * FROM auth_mail_outbox')).rows[0];
      assert.ok(delivered.sent_at);
      assert.equal(delivered.url, null);
      await database.pool
        .query(`INSERT INTO auth_mail_outbox (id,recipient,url,token_hash,expires_at)
      VALUES ('stale','player@example.com','https://tender.test/verify-email#old-token','superseded-digest',clock_timestamp()+interval '24 hours')`);
      await deliverAuthMail(
        database,
        { sendMail: async () => assert.fail('superseded work must never send') },
        'no-reply@tender.test',
      );
      assert.equal(
        (await database.pool.query("SELECT url FROM auth_mail_outbox WHERE id='stale'")).rows[0]
          .url,
        null,
      );
    } finally {
      await database.close();
      await admin.pool.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.close();
    }
  },
);
