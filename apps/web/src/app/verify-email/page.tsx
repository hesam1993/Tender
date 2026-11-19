'use client';
import { messages } from '@/locales/fa-IR';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { emailVerificationResultSchema, emailVerificationTokenSchema } from '@tender/contracts';
import { Button } from '@/components/ui/button';
import { VerificationMailHelp } from '@/components/auth/verification-mail-help';

type VerificationState = 'ready' | 'pending' | 'verified' | 'invalid' | 'unavailable';
const verificationMessages: Record<VerificationState, string> = {
  ready: messages.verificationReady,
  pending: messages.verificationPending,
  verified: messages.verificationSuccess,
  invalid: messages.verificationInvalid,
  unavailable: messages.verificationUnavailable,
};

export default function VerifyEmailPage() {
  const [state, setState] = useState<VerificationState>('ready');
  const busy = useRef(false);
  const pending = state === 'pending';
  const done = state === 'verified' || state === 'invalid';
  function finish(result: 'verified' | 'invalid') {
    // Clear bearer material only after a definitive result; preserve it on failure.
    window.history.replaceState(null, '', '/verify-email');
    setState(result);
  }
  async function verify() {
    if (busy.current || done) return;
    const token = emailVerificationTokenSchema.safeParse(window.location.hash.slice(1));
    if (!token.success) {
      finish('invalid');
      return;
    }
    busy.current = true;
    setState('pending');
    try {
      const response = await fetch('/api/v1/auth/verify-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: token.data }),
        cache: 'no-store',
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) throw new Error('Verification request unavailable');
      const result = emailVerificationResultSchema.safeParse(await response.json());
      if (!result.success) throw new Error('Invalid verification response');
      finish(result.data.verified ? 'verified' : 'invalid');
    } catch {
      setState('unavailable');
    } finally {
      busy.current = false;
    }
  }
  return (
    <main
      className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center gap-6 px-6 py-12"
      aria-busy={pending}
    >
      <h1 className="text-3xl font-semibold">{messages.verifyEmail}</h1>
      <p role="status" aria-live="polite" className="leading-8">
        {verificationMessages[state]}
      </p>
      {!done ? (
        <Button type="button" onClick={() => void verify()} disabled={pending}>
          {pending
            ? messages.checking
            : state === 'unavailable'
              ? messages.retryVerification
              : messages.confirmVerification}
        </Button>
      ) : null}
      {state !== 'verified' ? (
        <>
          <VerificationMailHelp />
          <Button asChild variant="outline">
            <Link href="/verification-request">{messages.requestFreshEmail}</Link>
          </Button>
        </>
      ) : null}
      {done ? (
        <>
          <Button asChild>
            <Link href="/signin">{messages.signin}</Link>
          </Button>
          <p className="text-sm leading-7 text-muted-foreground">
            {messages.currentAccountGuidance}
          </p>
          <Button asChild variant="outline">
            <Link href="/account">{messages.continueCurrentAccount}</Link>
          </Button>
        </>
      ) : null}
      <Button asChild variant="ghost">
        <Link href="/">{messages.backHome}</Link>
      </Button>
    </main>
  );
}
