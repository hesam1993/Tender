import test from 'node:test';
import assert from 'node:assert/strict';
import {
  passwordSchema,
  signupSchema,
  authAccepted,
  authEmailAcceptedSchema,
} from '@tender/contracts';
import { hashPassword, verifyPassword } from 'better-auth/crypto';
import { AuthController } from '../dist/auth/auth.controller.js';
import { AuthRateLimit, RegistrationService } from '../dist/auth/registration.service.js';

test('approved password boundaries and categories without normalization', () => {
  for (const value of ['ABCDEFG1!', 'Abcdef1!', 'A1!!!!!!', 'A1!' + 'x'.repeat(13)])
    assert.equal(passwordSchema.safeParse(value).success, true, value);
  for (const value of [
    'Abcd1!x',
    'A1!' + 'x'.repeat(14),
    'abcdef1!',
    'Abcdefg!',
    'Abcdef12',
    'Abcdef۱!',
    'Abcdef1! ',
    ' Abcdef1!',
    'Abcdef1!\n',
    'Abcdef1!\t',
    'Abcdef1!😀',
    'Abcdef1!پ',
  ])
    assert.equal(passwordSchema.safeParse(value).success, false, value);
  for (let code = 0; code < 128; code++) {
    assert.equal(
      passwordSchema.safeParse('Abcdef1!' + String.fromCharCode(code)).success,
      code >= 33 && code <= 126,
      `ASCII ${code}`,
    );
  }
});
test('normalizes only email and rejects unapproved signup fields', () => {
  assert.deepEqual(signupSchema.parse({ email: ' Player@Example.COM ', password: 'Abcdef1!' }), {
    email: 'player@example.com',
    password: 'Abcdef1!',
  });
  assert.equal(
    signupSchema.safeParse({ email: 'x@example.com', password: 'Abcdef1!', emailVerified: true })
      .success,
    false,
  );
});
test('Better Auth library hashes and verifies without storing plaintext', async () => {
  const value = 'Abcdef1!';
  const hash = await hashPassword(value);
  assert.notEqual(hash, value);
  assert.equal(await verifyPassword({ hash, password: value }), true);
  assert.equal(await verifyPassword({ hash, password: 'Wrongpass1!' }), false);
});
test('invalid registration never opens a database connection', async () => {
  const service = new RegistrationService(
    {
      pool: {
        connect() {
          assert.fail('must not connect');
        },
      },
    },
    'x'.repeat(32),
    'https://tender.test',
  );
  await assert.rejects(service.submit({ email: 'bad', password: 'bad' }, '127.0.0.1'));
});
function response() {
  return {
    headers: {},
    code: 0,
    data: undefined,
    setHeader(key, value) {
      this.headers[key] = value;
    },
    status(value) {
      this.code = value;
      return this;
    },
    json(value) {
      this.data = value;
      return this;
    },
  };
}
const req = {
  headers: { origin: 'https://tender.test' },
  is: (type) => type === 'application/json',
  socket: { remoteAddress: '127.0.0.1' },
};
test('transport rejects cross-origin or non-JSON writes before calling domain service', async () => {
  process.env.PUBLIC_APP_ORIGIN = 'https://tender.test';
  const controller = new AuthController({
    submit() {
      assert.fail('must not submit');
    },
  });
  for (const request of [
    { ...req, headers: { origin: 'https://evil.test' } },
    { ...req, headers: {} },
    { ...req, is: () => false },
  ]) {
    const res = response();
    await controller.signup({}, request, res);
    assert.equal(res.code, 403);
    assert.equal(res.headers['Cache-Control'], 'no-store');
  }
});
test('transport returns generic public result and authoritative retry time', async () => {
  process.env.PUBLIC_APP_ORIGIN = 'https://tender.test';
  const controller = new AuthController({ submit: async () => authAccepted });
  const res = response();
  await controller.signup({}, req, res);
  assert.equal(res.code, 202);
  assert.deepEqual(res.data, authAccepted);
  const limited = new AuthController({
    submit: async () => {
      throw new AuthRateLimit(53);
    },
  });
  const retry = response();
  await limited.signup({}, req, retry);
  assert.equal(retry.code, 429);
  assert.equal(retry.headers['Retry-After'], '53');
  assert.equal(JSON.stringify(retry.data).includes('exists'), false);
});

test('v1 accepted responses support old clients and additive retry metadata', () => {
  assert.equal(authEmailAcceptedSchema.safeParse(authAccepted).success, true);
  assert.equal(
    authEmailAcceptedSchema.parse({ ...authAccepted, retryAfter: 3600 }).retryAfter,
    3600,
  );
  assert.equal(
    authEmailAcceptedSchema.safeParse({ ...authAccepted, retryAfter: -1 }).success,
    false,
  );
});
