'use client';
import { useMemo, useSyncExternalStore } from 'react';
import { createAuthEmailRequest } from '@/lib/auth-email-request';
import { useRetryCountdown } from './use-retry-countdown';

export function useAuthEmailRequest(email: string, purpose: 'verification' | 'recovery') {
  const request = useMemo(
    () => createAuthEmailRequest(purpose === 'recovery' ? 'required' : 'optional'),
    [purpose],
  );
  const status = useSyncExternalStore(request.subscribe, request.status, request.status);
  const retry = useRetryCountdown(`${purpose}:${email.trim().toLowerCase()}`);
  return {
    status,
    pending: status === 'pending',
    remaining: retry.remaining,
    blocked: status === 'pending' || retry.remaining > 0,
    clearFeedback: request.clearFeedback,
    async submit(path: string, body: object) {
      if (retry.remaining > 0) return null;
      const result = await request.submit(path, body);
      if (result && 'retryAfter' in result) retry.start(result.retryAfter);
      return result;
    },
  };
}
