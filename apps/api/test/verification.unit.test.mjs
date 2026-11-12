import test from 'node:test';
import assert from 'node:assert/strict';
import { EmailVerificationService } from '../dist/auth/email-verification.service.js';
import { emailVerificationRequestSchema, emailVerificationResultSchema } from '@tender/contracts';
import { AuthController } from '../dist/auth/auth.controller.js';

test('malformed tokens cannot touch persistence', async () => {
  const service = new EmailVerificationService({
    pool: {
      connect() {
        assert.fail('must not access database');
      },
    },
  });
  for (const token of [
    undefined,
    null,
    '',
    'short',
    'A'.repeat(42),
    'A'.repeat(44),
    'A'.repeat(42) + '!',
  ])
    assert.equal(await service.verify(token), false);
});
test('verification runtime contracts preserve v1 booleans and tolerate additive fields', () => {
  assert.equal(
    emailVerificationRequestSchema.safeParse({ token: 'A'.repeat(43), futureField: true }).success,
    true,
  );
  assert.deepEqual(emailVerificationResultSchema.parse({ verified: true, futureField: true }), {
    verified: true,
  });
  for (const verified of ['true', 1, null, undefined])
    assert.equal(emailVerificationResultSchema.safeParse({ verified }).success, false);
});
test('verification transport keeps results uncached, generic and free of session cookies', async () => {
  process.env.PUBLIC_APP_ORIGIN = 'https://tender.test';
  const calls = [];
  const controller = new AuthController(
    {},
    {
      verify: async (token) => {
        calls.push(token);
        return token === 'A'.repeat(43);
      },
    },
  );
  for (const body of [{ token: 'A'.repeat(43) }, { token: 'invalid' }, {}]) {
    const res = {
      headers: {},
      setHeader(k, v) {
        this.headers[k] = v;
      },
      status(code) {
        this.code = code;
        return this;
      },
      json(value) {
        this.data = value;
        return this;
      },
    };
    await controller.verify(
      body,
      { headers: { origin: 'https://tender.test' }, is: () => true },
      res,
    );
    assert.equal(res.code, 202);
    assert.equal(res.headers['Cache-Control'], 'no-store');
    assert.equal(res.headers['Set-Cookie'], undefined);
    assert.deepEqual(res.data, { verified: body.token === 'A'.repeat(43) });
  }
  assert.deepEqual(calls, ['A'.repeat(43), undefined, undefined]);
});
