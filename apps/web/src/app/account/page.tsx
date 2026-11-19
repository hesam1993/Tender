'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { currentAccountSchema, type CurrentAccount } from '@tender/contracts';
import { messages } from '@/locales/fa-IR';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  sessionChannel,
  sessionInvalidatedEvent,
  setAccountIdentity,
} from '@/lib/session-lifecycle';

export default function AccountPage() {
  const [account, setAccount] = useState<CurrentAccount | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'unauthorized' | 'unavailable'>(
    'loading',
  );
  const generation = useRef(0);
  const request = useRef<AbortController | null>(null);
  async function load(activity = false) {
    const current = ++generation.current;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setAccount(null);
    setStatus('loading');
    try {
      const response = await fetch(
        activity ? '/api/v1/auth/session-activity' : '/api/v1/auth/current-session',
        {
          method: activity ? 'POST' : 'GET',
          ...(activity ? { headers: { 'Content-Type': 'application/json' }, body: '{}' } : {}),
          cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
        },
      );
      if (current !== generation.current) return;
      if (response.status === 401) {
        setAccountIdentity(null);
        setStatus('unauthorized');
        return;
      }
      if (!response.ok) throw new Error('Account unavailable');
      const value = currentAccountSchema.parse(await response.json());
      if (current !== generation.current) return;
      setAccountIdentity({ userId: value.user.id, sessionId: value.session.id });
      setAccount(value);
      setStatus('ready');
    } catch {
      if (current === generation.current && !controller.signal.aborted) setStatus('unavailable');
    }
  }
  useEffect(() => {
    void load(true);
    const invalidate = () => {
      setAccountIdentity(null);
      void load();
    };
    const visible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    const channel = 'BroadcastChannel' in window ? new BroadcastChannel(sessionChannel) : null;
    if (channel) channel.onmessage = invalidate;
    window.addEventListener(sessionInvalidatedEvent, invalidate);
    window.addEventListener('focus', visible);
    document.addEventListener('visibilitychange', visible);
    const hide = () => {
      generation.current++;
      request.current?.abort();
      setAccount(null);
      setStatus('loading');
    };
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', visible);
    return () => {
      generation.current++;
      request.current?.abort();
      channel?.close();
      window.removeEventListener(sessionInvalidatedEvent, invalidate);
      window.removeEventListener('focus', visible);
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', visible);
    };
  }, []);
  return (
    <main
      className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center gap-6 px-6 py-12"
      aria-busy={status === 'loading'}
    >
      <h1 className="text-3xl font-semibold">{messages.accountTitle}</h1>
      {account ? (
        <>
          <p>
            {messages.emailPrefix} <bdi>{account.user.email}</bdi>
          </p>
          <p>{messages.accountVerified}</p>
          <p className="leading-8 text-muted-foreground">{messages.accountFeaturesUnavailable}</p>
        </>
      ) : (
        <Alert role="status">
          <AlertDescription>
            {status === 'loading'
              ? messages.accountLoading
              : status === 'unauthorized'
                ? messages.sessionRequired
                : messages.connectionFailed}
          </AlertDescription>
        </Alert>
      )}
      <Button onClick={() => void load(true)} disabled={status === 'loading'}>
        {messages.refreshAccount}
      </Button>
      {status === 'unauthorized' ? (
        <Button asChild variant="outline">
          <Link href="/signin">{messages.signin}</Link>
        </Button>
      ) : null}
    </main>
  );
}
