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
