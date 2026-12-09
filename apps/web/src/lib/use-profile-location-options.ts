import { useEffect, useEffectEvent, useState } from 'react';
import { requestLocationOptions } from './player-profile-client';

export function useLocationOptions(
  sessionId: string,
  onSessionChanged: () => void,
  cityId?: string,
) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    cityId: string | undefined;
    attempt: number;
    value: Awaited<ReturnType<typeof requestLocationOptions>>;
  }>();
  const sessionChanged = useEffectEvent(onSessionChanged);

  useEffect(() => {
    if (cityId === '') return;
    const controller = new AbortController();
    void requestLocationOptions(sessionId, controller.signal, cityId).then((value) => {
      if (controller.signal.aborted) return;
      if (value.status === 'session-changed') sessionChanged();
      else setResult({ cityId, attempt, value });
    });
    return () => controller.abort();
  }, [sessionId, cityId, attempt]);

  return {
    result: result?.cityId === cityId && result?.attempt === attempt ? result?.value : undefined,
    retry: () => setAttempt((current) => current + 1),
  };
}
