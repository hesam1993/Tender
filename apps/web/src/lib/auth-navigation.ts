export const sessionRecoverySignin = '/signin?reason=session&returnTo=%2Faccount';

const signinCallers = {
  signup: '/signup',
  verification: '/verification-request',
} as const;

export function signinEntryHref(caller: keyof typeof signinCallers) {
  return `/signin?from=${caller}`;
}

const recoveryCallers = {
  welcome: '/',
  signup: '/signup',
  signin: '/signin',
  'session-signin': sessionRecoverySignin,
  'signup-signin': signinEntryHref('signup'),
  'verification-signin': signinEntryHref('verification'),
  verification: '/verification-request',
} as const;

type RecoveryCaller = keyof typeof recoveryCallers;

export function recoveryRequestHref(caller: RecoveryCaller) {
  return `/password/reset?from=${caller}`;
}

export function signinNavigation(
  from: string | string[] | undefined,
  reason: string | string[] | undefined,
) {
  const recovering = (Array.isArray(reason) ? reason[0] : reason) === 'session';
  const caller = !recovering && (from === 'signup' || from === 'verification') ? from : null;
  const recoveryCaller: RecoveryCaller = recovering
    ? 'session-signin'
    : caller
      ? `${caller}-signin`
      : 'signin';
  return {
    recovering,
    backHref: caller ? signinCallers[caller] : '/',
    recoveryHref: recoveryRequestHref(recoveryCaller),
  };
}

export function recoveryNavigation(search: string, hasProof: boolean) {
  const caller = new URLSearchParams(search).get('from');
  if (!hasProof && caller !== null && Object.hasOwn(recoveryCallers, caller)) {
    const knownCaller = caller as RecoveryCaller;
    return {
      href: recoveryRequestHref(knownCaller),
      backHref: recoveryCallers[knownCaller],
    };
  }
  return { href: '/password/reset', backHref: '/signin' };
}
