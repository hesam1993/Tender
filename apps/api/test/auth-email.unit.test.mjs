import test from 'node:test';
import assert from 'node:assert/strict';
import { requestAuthEmail, AuthRateLimit } from '../dist/auth/auth-email.js';
const request = {
  email: 'unknown@example.test',
  ip: '192.0.2.1',
  origin: 'https://tender.test',
  purpose: 'verification',
};
function fixture(retries) {
  let released = false;
  const client = {
    async query(sql) {
      if (sql.includes('AS retry')) return { rows: [{ retry: retries.shift() }] };
      if (sql.includes('auth_mail_outbox')) assert.fail('unknown account must not issue mail');
      return { rows: [] };
    },
    release() {
      released = true;
    },
  };
  return { database: { pool: { connect: async () => client } }, released: () => released };
}
test('email admission returns the longer IP wait without revealing unknown account eligibility', async () => {
  const db = fixture([0, 900, 0, 60]);
  assert.equal(await requestAuthEmail(db.database, request, async () => undefined), 900);
  assert.equal(db.released(), true);
});
test('address-limited admission cannot reach account work', async () => {
  const db = fixture([0, 0, 42.1]);
  await assert.rejects(
    requestAuthEmail(db.database, request, async () =>
      assert.fail('limited request reached account'),
    ),
    (error) => error instanceof AuthRateLimit && error.retryAfter === 43,
  );
  assert.equal(db.released(), true);
});
test('failed account preparation propagates failure and releases the connection', async () => {
  const db = fixture([0, 0, 0, 60]);
  const failure = new Error('account unavailable');
  await assert.rejects(
    requestAuthEmail(db.database, request, async () => {
      throw failure;
    }),
    (error) => error === failure,
  );
  assert.equal(db.released(), true);
});
