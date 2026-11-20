import test from 'node:test';
import assert from 'node:assert/strict';
import {
  passwordResetSchema,
  passwordResetCheckSchema,
  passwordResetResultSchema,
} from '@tender/contracts';
import { PasswordResetService } from '../dist/auth/password-reset.service.js';
const token = 'A'.repeat(43);
test('reset shares exact signup policy, confirmation and strict bounded proof authority', async () => {
  const body = (newPassword) => ({ token, newPassword, confirmPassword: newPassword });
  for (const password of ['ABCDEF1!', 'ABCDEFGHIJKLMN1!', 'Abcdef1!', 'A123456~']) {
    assert.equal(passwordResetSchema.safeParse(body(password)).success, true);
  }
  for (const password of [
    'ABCDE1!',
    'ABCDEFGHIJKLMNO1!',
    'abcdef1!',
    'ABCDEFG!',
    'ABCDEF12',
    'Abcd 12!',
    'Abcdef1!\n',
    'Abcdef۱!',
    'رمزAbc1!',
    'Abcdef1😀',
  ]) {
    assert.equal(passwordResetSchema.safeParse(body(password)).success, false);
  }
  for (const invalid of [
    { ...body('Abcdef1!'), confirmPassword: 'Abcdef2!' },
    { ...body('Abcdef1!'), userId: 'other' },
    { ...body('Abcdef1!'), purpose: 'verification' },
    { ...body('Abcdef1!'), token: 'A'.repeat(44) },
  ])
    assert.equal(passwordResetSchema.safeParse(invalid).success, false);
  for (const invalid of [
    { token: 'bad' },
    { token, email: 'other@example.test' },
    { token, redirect: '/account' },
  ])
    assert.equal(passwordResetCheckSchema.safeParse(invalid).success, false);
  const service = new PasswordResetService({
    pool: {
      connect() {
        assert.fail('invalid input connected');
      },
    },
  });
  await assert.rejects(service.submit(body('bad'), new Headers()));
  await assert.rejects(service.inspect({ token: 'bad' }));
  assert.equal(
    passwordResetResultSchema.safeParse({
      status: 'reset',
      destination: '/account',
      userId: 'x',
      incomingSessionInvalidated: false,
    }).success,
    false,
  );
});
