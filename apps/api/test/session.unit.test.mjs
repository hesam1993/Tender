import test from 'node:test';
import assert from 'node:assert/strict';
import { allowedReturnTarget, signInSchema } from '@tender/contracts';
import { SessionController } from '../dist/auth/session.controller.js';
import { SessionUnauthorized } from '../dist/auth/session.service.js';

function response() {
  return {
    headers: {},
    code: 0,
    data: null,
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
test('sign-in preserves incorrect credentials verbatim for generic failure accounting', () => {
  for (const password of ['bad', 'Abcdef1! ', 'پاسخ', '']) {
    const value = signInSchema.parse({ email: ' ACTOR@EXAMPLE.TEST ', password });
    assert.equal(value.email, 'actor@example.test');
    assert.equal(value.password, password);
  }
  assert.equal(
    signInSchema.safeParse({ email: 'actor@example.test', password: 'x'.repeat(1025) }).success,
    false,
  );
  assert.equal(
    signInSchema.safeParse({ email: 'actor@example.test', password: 'Abcdef1!', userId: 'other' })
      .success,
    false,
  );
});
test('return targets cannot escape the delivered account surface', () => {
  for (const value of [
    undefined,
    null,
    'https://evil.test',
    '//evil.test',
    '/onboarding',
    '/discovery',
    '/account?next=//evil.test',
    '/account#x',
    '/%2f%2fevil.test',
    'javascript:alert(1)',
    '\\\\evil.test',
    '/api/v1/auth/sign-in',
    '/account',
  ])
    assert.equal(allowedReturnTarget(value, 'https://tender.test'), '/account');
});
test('session transport distinguishes unavailable infrastructure from unauthorized sessions without exposing errors', async () => {
  for (const [failure, expected] of [
    [new SessionUnauthorized(), 401],
    [new Error('secret database detail'), 503],
  ]) {
    const controller = new SessionController(
      {},
      {
        withCurrent: async () => {
          throw failure;
        },
      },
    );
    const res = response();
    const previous = console.error;
    console.error = () => {};
    try {
      await controller.current({ headers: { cookie: 'credential' } }, res);
    } finally {
      console.error = previous;
    }
    assert.equal(res.code, expected);
    assert.equal(res.headers['Cache-Control'], 'no-store');
    assert.equal(JSON.stringify(res.data).includes('secret'), false);
  }
});

test('authenticated password-change contract uses policy, exact confirmation and a rejection-only session guard', async () => {
  const { passwordChangeSchema, passwordChangeResultSchema } = await import('@tender/contracts');
  const data = {
    currentPassword: 'bad password ',
    newPassword: 'Abcdef1!',
    confirmPassword: 'Abcdef1!',
    expectedSessionId: 'current',
  };
  assert.equal(passwordChangeSchema.parse(data).currentPassword, 'bad password ');
  for (const changed of [
    { ...data, currentPassword: 'x'.repeat(1025) },
    { ...data, expectedSessionId: '' },
    { ...data, confirmPassword: 'Otherpass2!' },
    { ...data, userId: 'other' },
    { ...data, newPassword: 'Abcdef1! ' },
  ])
    assert.equal(passwordChangeSchema.safeParse(changed).success, false);
  assert.equal(
    passwordChangeResultSchema.safeParse({ status: 'changed', token: 'secret' }).success,
    false,
  );
  assert.equal(passwordChangeResultSchema.safeParse({ status: 'incorrect-current' }).success, true);
});
