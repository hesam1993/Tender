'use client';
import { useEffect, useSyncExternalStore } from 'react';
import { signOutCoordinator, signOutStateEvent } from '@/lib/sign-out-coordinator';
import { pendingSignOutPrefix, hasEmergencySignOut } from '@/lib/sign-out-store';
import { sessionChannel } from '@/lib/session-lifecycle';
import { messages } from '@/locales/fa-IR';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
const subscribe = (callback: () => void) => {
  window.addEventListener(signOutStateEvent, callback);
  return () => window.removeEventListener(signOutStateEvent, callback);
};
export function useSignOutStatus() {
  return useSyncExternalStore(subscribe, signOutCoordinator.status, () => 'checking' as const);
}
export function SignOutLifecycle() {
  useEffect(() => {
    let running = false,
      stopped = false,
      delay = 1000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      // A cross-tab hint must hide private UI before waiting for an in-flight HTTP transition.
      try {
        if (hasEmergencySignOut()) signOutCoordinator.hintPending();
      } catch {
        signOutCoordinator.hintStorageError();
      }
      if (running || stopped) return;
      running = true;
      clearTimeout(timer);
      try {
        await signOutCoordinator.probe();
        delay = 1000;
      } catch {
        delay = Math.min(delay * 2, 30000);
      } finally {
        running = false;
        if (!stopped && ['pending', 'storage-error'].includes(signOutCoordinator.status()))
          timer = setTimeout(() => void check(), delay);
      }
    };
    const retry = () => {
      void check();
    };
    const storage = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(pendingSignOutPrefix)) retry();
    };
    const channel = 'BroadcastChannel' in window ? new BroadcastChannel(sessionChannel) : null;
    if (channel) channel.onmessage = retry;
    window.addEventListener('online', retry);
    window.addEventListener('pageshow', retry);
    window.addEventListener('storage', storage);
    void check();
    return () => {
      stopped = true;
      clearTimeout(timer);
      channel?.close();
      window.removeEventListener('online', retry);
      window.removeEventListener('pageshow', retry);
      window.removeEventListener('storage', storage);
    };
  }, []);
  return null;
}
export function SignOutNotice() {
  const status = useSignOutStatus();
  if (status !== 'pending' && status !== 'storage-error') return null;
  return (
    <Alert role="status">
      <AlertDescription>
        <p>
          {status === 'storage-error' ? messages.signOutStorageFailure : messages.signOutPending}
        </p>
        <Button variant="outline" onClick={() => void signOutCoordinator.probe().catch(() => {})}>
          {messages.retrySignOut}
        </Button>
      </AlertDescription>
    </Alert>
  );
}
