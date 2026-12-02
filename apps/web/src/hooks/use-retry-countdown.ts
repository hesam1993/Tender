'use client';
import { useEffect, useState } from 'react';
import { remainingRetrySeconds } from '@/lib/auth-email-request';

export function useRetryCountdown(scope: string) {
  const [retry, setRetry] = useState({ scope: '', deadline: 0 });
  const [now, setNow] = useState(0);
  const remaining = retry.scope === scope ? remainingRetrySeconds(retry.deadline, now) : 0;
  useEffect(() => {
    if (!retry.deadline || retry.scope !== scope) return;
    const refresh = () => {
      const current = Date.now();
      setNow(current);
      if (current >= retry.deadline) clearInterval(timer);
    };
    const timer = setInterval(refresh, 1000);
    // Recalculate from the deadline after a tab is suspended or becomes visible.
    document.addEventListener('visibilitychange', refresh);
    refresh();
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [retry.deadline, retry.scope, scope]);
  function start(seconds: number) {
    const current = Date.now();
    setNow(current);
    setRetry({ scope, deadline: current + seconds * 1000 });
  }
  return { remaining, start };
}
