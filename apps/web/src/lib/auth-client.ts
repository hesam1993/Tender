import {
  authEmailAcceptedSchema,
  currentAccountSchema,
  emailVerificationResultSchema,
} from '@tender/contracts';

export function postAuth(
  path: string,
  body: unknown,
  signal?: AbortSignal,
  awaitSettlement = false,
) {
  return fetch(`/api/v1/auth/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
    signal: signal ?? (awaitSettlement ? null : AbortSignal.timeout(20000)),
  });
}

type EmailRequestResult =
  | { status: 'accepted' | 'rate-limited'; retryAfter: unknown; retryAfterHeader: string | null }
  | { status: 'failed' | 'connection-failed' };

async function requestAuthEmail(path: string, data: object): Promise<EmailRequestResult> {
  try {
    const response = await postAuth(path, data);
    if (response.ok) {
      const result = authEmailAcceptedSchema.parse(await response.json());
      return {
        status: 'accepted',
        retryAfter: result.retryAfter,
        retryAfterHeader: response.headers.get('Retry-After'),
      };
    }
    if (response.status === 429) {
      const result = (await response.json().catch(() => null)) as { retryAfter?: unknown } | null;
      return {
        status: 'rate-limited',
        retryAfter: result?.retryAfter,
        retryAfterHeader: response.headers.get('Retry-After'),
      };
    }
    return { status: 'failed' };
  } catch {
    return { status: 'connection-failed' };
  }
}

export type SignupEmailRequest =
  | { path: 'sign-up'; data: { email: string; password: string } }
  | { path: 'verification-requests'; data: { email: string; password?: never } };

export function requestSignupEmail({ path, data }: SignupEmailRequest) {
  return requestAuthEmail(path, data);
}

export function requestPasswordRecovery(data: { email: string }) {
  return requestAuthEmail('password-recovery-requests', data);
}

export async function verifyEmail(token: string): Promise<'verified' | 'invalid' | 'unavailable'> {
  try {
    const response = await postAuth('verify-email', { token });
    if (!response.ok) return 'unavailable';
    const result = emailVerificationResultSchema.parse(await response.json());
    return result.verified ? 'verified' : 'invalid';
  } catch {
    return 'unavailable';
  }
}

export async function readAccount(activity: boolean, signal: AbortSignal) {
  const response = activity
    ? await postAuth('session-activity', {}, signal)
    : await fetch('/api/v1/auth/current-session', { cache: 'no-store', signal });
  if (response.status === 401) return null;
  if (!response.ok) throw new Error('Account unavailable');
  return currentAccountSchema.parse(await response.json());
}
