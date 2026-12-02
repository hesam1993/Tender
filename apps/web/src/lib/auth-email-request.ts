import { authEmailAcceptedSchema } from '@tender/contracts';

/** Retry-After can be seconds or an HTTP date. Tolerate older v1 responses. */
export function retryAfterSeconds(
  header: string | null,
  bodySeconds: unknown,
  fallback = 60,
  now = Date.now(),
): number {
  if (header !== null && /^\d+$/.test(header.trim())) {
    const seconds = Number(header);
    if (Number.isSafeInteger(seconds)) return seconds;
  }
  if (typeof bodySeconds === 'number' && Number.isSafeInteger(bodySeconds) && bodySeconds >= 0)
    return bodySeconds;
  if (header && /GMT$/i.test(header.trim())) {
    const deadline = Date.parse(header);
    if (Number.isFinite(deadline)) return Math.max(0, Math.ceil((deadline - now) / 1000));
  }
  return fallback;
}
export function remainingRetrySeconds(deadline: number, now: number): number {
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}

export type AuthEmailRequestStatus =
  'idle' | 'pending' | 'accepted' | 'limited' | 'failed' | 'unavailable';

// A fresh instance belongs to one mounted email-request flow; request bodies are never retained.
export function createAuthEmailRequest(
  acceptedBody: 'optional' | 'required',
  send: typeof fetch = fetch,
) {
  let status: AuthEmailRequestStatus = 'idle';
  const listeners = new Set<() => void>();
  function update(next: AuthEmailRequestStatus) {
    status = next;
    for (const listener of listeners) listener();
  }
  return {
    status: () => status,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    clearFeedback() {
      if (status !== 'pending') update('idle');
    },
    async submit(path: string, body: object) {
      if (status === 'pending') return null;
      update('pending');
      try {
        const response = await send(path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          cache: 'no-store',
          signal: AbortSignal.timeout(20000),
        });
        if (response.ok) {
          const parsed = authEmailAcceptedSchema.safeParse(await response.json().catch(() => null));
          if (!parsed.success && acceptedBody === 'required')
            throw new Error('Invalid accepted response');
          const retryAfter = retryAfterSeconds(
            response.headers.get('Retry-After'),
            parsed.success ? parsed.data.retryAfter : undefined,
          );
          update('accepted');
          return { status: 'accepted' as const, retryAfter };
        }
        if (response.status === 429) {
          const parsed = (await response.json().catch(() => null)) as {
            retryAfter?: unknown;
          } | null;
          const retryAfter = retryAfterSeconds(
            response.headers.get('Retry-After'),
            parsed?.retryAfter,
          );
          update('limited');
          return { status: 'limited' as const, retryAfter };
        }
        update('failed');
        return { status: 'failed' as const };
      } catch {
        update('unavailable');
        return { status: 'unavailable' as const };
      }
    },
  };
}
