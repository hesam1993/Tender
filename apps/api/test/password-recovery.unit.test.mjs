import test from 'node:test';
import assert from 'node:assert/strict';
import {
  authEmailSchema,
  passwordRecoveryAccepted,
  authEmailAcceptedSchema,
} from '@tender/contracts';
import { PasswordRecoveryService } from '../dist/auth/password-recovery.service.js';
import { AuthController } from '../dist/auth/auth.controller.js';
import { requestAuthEmail, AuthRateLimit } from '../dist/auth/auth-email.js';

test('recovery is strict email-only, normalized, and has a generic compatible accepted shape', () => {
  assert.deepEqual(authEmailSchema.parse({ email: ' User@Example.Test ' }), {
    email: 'user@example.test',
  });
  for (const extra of [
    { password: 'Abcdef1!' },
    { userId: 'owner' },
    { purpose: 'verification' },
    { returnTo: 'https://evil.test' },
  ])
    assert.equal(
      authEmailSchema.safeParse({ email: 'user@example.test', ...extra }).success,
      false,
    );
  assert.equal(authEmailAcceptedSchema.safeParse(passwordRecoveryAccepted).success, true);
  assert.equal(
    authEmailAcceptedSchema.safeParse({ ...passwordRecoveryAccepted, retryAfter: 3600 }).success,
    true,
  );
});

test('invalid recovery input cannot connect, and limited admission cannot reserve or issue', async () => {
  const service = new PasswordRecoveryService(
    {
      pool: {
        connect() {
          assert.fail('invalid input opened database');
        },
      },
    },
    'https://tender.test',
  );
  await assert.rejects(service.submit({ email: 'bad' }, 'test'));
  let released = false;
  await assert.rejects(
    requestAuthEmail(
      {
        pool: {
          connect: async () => ({
            async query(sql) {
              if (sql.includes('AS retry')) return { rows: [{ retry: '12.1' }] };
              return { rows: [] };
            },
            release() {
              released = true;
            },
          }),
        },
      },
      {
        email: 'user@example.test',
        ip: '192.0.2.1',
        origin: 'https://tender.test',
        purpose: 'password-reset',
      },
      async () => assert.fail('IP-limited request reached account preparation'),
    ),
    (e) => e instanceof AuthRateLimit && e.retryAfter === 13,
  );
  assert.equal(released, true);
});

test('recovery transport denies CSRF/non-JSON and never logs request secrets on failure', async () => {
  const previousOrigin = process.env.PUBLIC_APP_ORIGIN;
  process.env.PUBLIC_APP_ORIGIN = 'https://tender.test';
  const original = console.error;
  const logs = [];
  console.error = (line) => logs.push(line);
  const response = () => ({
    headers: {},
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(code) {
      this.code = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  });
  const req = {
    headers: { origin: 'https://tender.test' },
    is: () => true,
    socket: { remoteAddress: 'test' },
  };
  try {
    const denied = new AuthController(null, null, {
      submit() {
        assert.fail('forbidden request admitted');
      },
    });
    for (const altered of [
      { headers: {} },
      { headers: { origin: 'https://evil.test' } },
      { is: () => false },
    ]) {
      const res = response();
      await denied.recover({}, { ...req, ...altered }, res);
      assert.equal(res.code, 403);
      assert.equal(res.headers['Cache-Control'], 'no-store');
    }
    const failed = new AuthController(null, null, {
      submit() {
        throw new Error('private@example.test secret-token');
      },
    });
    const res = response();
    await failed.recover({ email: 'private@example.test' }, req, res);
    assert.equal(res.code, 503);
    assert.equal(logs.length, 1);
    assert.doesNotMatch(JSON.stringify([logs, res.body]), /private@example|secret-token/);
  } finally {
    console.error = original;
    if (previousOrigin === undefined) delete process.env.PUBLIC_APP_ORIGIN;
    else process.env.PUBLIC_APP_ORIGIN = previousOrigin;
  }
});
