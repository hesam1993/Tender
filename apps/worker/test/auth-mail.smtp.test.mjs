import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createDatabase } from '@tender/database';
import nodemailer from 'nodemailer';
import { SMTPServer } from 'smtp-server';
import { deliverAuthMail } from '../dist/auth-mail.js';

test(
  'actual loopback SMTP rejection retries the same committed outbox link and later records acceptance',
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const schema = `smtp_test_${randomUUID().replaceAll('-', '')}`;
    const admin = createDatabase(process.env.TEST_DATABASE_URL);
    await admin.pool.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL);
    url.searchParams.set('options', `-csearch_path=${schema}`);
    const database = createDatabase(url.toString());
    let reject = true;
    const received = [];
    const server = new SMTPServer({
      disabledCommands: ['AUTH', 'STARTTLS'],
      onData(stream, session, callback) {
        const chunks = [];
        stream.on('data', (chunk) => chunks.push(chunk));
        stream.on('end', () => {
          if (reject) {
            const error = new Error('Temporary local test failure');
            error.responseCode = 451;
            callback(error);
          } else {
            received.push(Buffer.concat(chunks).toString());
            callback();
          }
        });
      },
    });
    let transport;
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
      transport = nodemailer.createTransport({
        host: '127.0.0.1',
        port: server.server.address().port,
        secure: false,
        ignoreTLS: true,
      });
      const sql = await readFile(
        new URL('../../../packages/database/migrations/0000_rainy_psynapse.sql', import.meta.url),
        'utf8',
      );
      await database.pool.query(sql.replaceAll('"public".', `"${schema}".`));
      await database.pool
        .query(`INSERT INTO auth_user (id,name,email) VALUES ('smtp-user','','smtp@example.test');
      INSERT INTO auth_email_link (email,purpose,token_hash,user_id,expires_at) VALUES ('smtp@example.test','verification','smtp-hash','smtp-user',clock_timestamp()+interval '24 hours');
      INSERT INTO auth_mail_outbox (id,recipient,url,token_hash,expires_at) VALUES ('smtp-mail','smtp@example.test','https://tender.test/verify-email#same-token','smtp-hash',clock_timestamp()+interval '24 hours')`);
      await deliverAuthMail(database, transport, 'no-reply@tender.test');
      const failed = (await database.pool.query('SELECT * FROM auth_mail_outbox')).rows[0];
      assert.equal(failed.sent_at, null);
      assert.equal(failed.attempts, 1);
      assert.ok(failed.url.endsWith('#same-token'));
      reject = false;
      await database.pool.query(
        "UPDATE auth_mail_outbox SET available_at=clock_timestamp()-interval '1 second'",
      );
      await deliverAuthMail(database, transport, 'no-reply@tender.test');
      const sent = (await database.pool.query('SELECT * FROM auth_mail_outbox')).rows[0];
      assert.ok(sent.sent_at);
      assert.equal(sent.url, null);
      assert.equal(received.length, 1);
      assert.match(received[0], /Message-ID: <smtp-mail@tender>/i);
      assert.match(received[0], /To: smtp@example.test/i);
      assert.equal(
        (await database.pool.query('SELECT * FROM auth_email_link')).rows[0].token_hash,
        'smtp-hash',
      );
    } finally {
      transport?.close();
      await new Promise((resolve) => server.close(resolve));
      await database.close();
      await admin.pool.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.close();
    }
  },
);
