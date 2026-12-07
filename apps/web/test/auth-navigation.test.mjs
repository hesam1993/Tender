import test from 'node:test';
import assert from 'node:assert/strict';
import { recoveryNavigation, signinNavigation } from '../src/lib/auth-navigation.ts';

test('recovery can restore sign-in and its own known caller', () => {
  assert.equal(recoveryNavigation('?from=signup-signin', false).backHref, '/signin?from=signup');
  assert.equal(
    recoveryNavigation('?from=verification-signin', false).backHref,
    '/signin?from=verification',
  );
  assert.equal(
    recoveryNavigation('?from=session-signin', false).backHref,
    '/signin?reason=session&returnTo=%2Faccount',
  );
});

test('recovery drops unknown caller data and always returns from proof entry to sign-in', () => {
  const fallback = { href: '/password/reset', backHref: '/signin' };
  assert.deepEqual(recoveryNavigation('?from=__proto__', false), fallback);
  assert.deepEqual(recoveryNavigation('?from=signup&extra=value', true), fallback);
  assert.deepEqual(recoveryNavigation('?from=signup&extra=value', false), {
    href: '/password/reset?from=signup',
    backHref: '/signup',
  });
});

test('sign-in keeps the caller separate from expired-session navigation', () => {
  assert.deepEqual(signinNavigation('signup', undefined), {
    recovering: false,
    backHref: '/signup',
    recoveryHref: '/password/reset?from=signup-signin',
  });
  assert.deepEqual(signinNavigation('signup', 'session'), {
    recovering: true,
    backHref: '/',
    recoveryHref: '/password/reset?from=session-signin',
  });
  assert.equal(signinNavigation(['signup', 'verification'], undefined).backHref, '/');
});
