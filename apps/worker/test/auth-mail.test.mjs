import test from 'node:test';
import assert from 'node:assert/strict';
import { deliverAuthMail } from '../dist/auth-mail.js';
function fixture(mail) {
  const calls = [];
  const client = {
    async query(sql, values) {
      calls.push({ sql, values });
      return { rows: sql.includes('FOR UPDATE OF o') && mail ? [mail] : [] };
    },
    release() {
      calls.push({ sql: 'RELEASE' });
    },
  };
  return { database: { pool: { connect: async () => client } }, calls };
}
const mail = {
  id: 'durable-job-id',
  recipient: 'player@example.com',
  url: 'https://tender.test/verify-email#opaque',
  attempts: 0,
};
test('successful mail uses stable identity and newest-link guidance, then clears URL after delivery', async () => {
  const { database, calls } = fixture(mail);
  const messages = [];
  assert.equal(
    await deliverAuthMail(
      database,
      {
        sendMail: async (value) => {
          messages.push(value);
        },
      },
      'Tender <no-reply@tender.test>',
    ),
    true,
  );
  assert.equal(messages[0].messageId, '<durable-job-id@tender>');
  assert.ok(messages[0].text.includes(mail.url));
  assert.ok(messages[0].text.includes('فقط جدیدترین پیوند معتبر است'));
  assert.ok(calls.some((x) => x.sql.includes('sent_at = clock_timestamp(), url = NULL')));
  assert.equal(calls.at(-2).sql, 'COMMIT');
  assert.equal(calls.at(-1).sql, 'RELEASE');
});
test('SMTP failure preserves existing issuance and schedules retry, never marks sent', async () => {
  const { database, calls } = fixture({ ...mail, attempts: 3 });
  const previous = console.error;
  console.error = () => {};
  try {
    await deliverAuthMail(
      database,
      {
        sendMail: async () => {
          throw new Error('transport unavailable');
        },
      },
      'no-reply@tender.test',
    );
  } finally {
    console.error = previous;
  }
  assert.ok(calls.some((x) => x.sql.includes('attempts = attempts + 1') && x.values[1] === 240));
  assert.equal(
    calls.some((x) => x.sql.includes('sent_at = clock_timestamp()')),
    false,
  );
  assert.equal(
    calls.some((x) => /INSERT INTO|UPDATE auth_email_link/.test(x.sql)),
    false,
  );
});
test('empty eligible queue never calls SMTP', async () => {
  const { database } = fixture();
  assert.equal(
    await deliverAuthMail(
      database,
      { sendMail: async () => assert.fail('SMTP must not run') },
      'no-reply@tender.test',
    ),
    false,
  );
});
