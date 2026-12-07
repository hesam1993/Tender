export const sessionRecoverySignin = '/signin?reason=session&returnTo=%2Faccount';

const recoveryCallers = {
  welcome: '/',
  signup: '/signup',
  signin: '/signin',
  'session-signin': sessionRecoverySignin,
  verification: '/verification-request',
} as const;

type RecoveryCaller = keyof typeof recoveryCallers;

export function recoveryRequestHref(caller: RecoveryCaller) {
  return `/password/reset?from=${caller}`;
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
