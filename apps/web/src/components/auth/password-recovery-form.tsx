'use client';
import { messages } from '@/locales/fa-IR';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field, FieldLabel, FieldGroup, FieldError } from '@/components/ui/field';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { authEmailAcceptedSchema, authEmailSchema } from '@tender/contracts';
import { useRetryCountdown } from '@/hooks/use-retry-countdown';
import { retryAfterSeconds } from '@/lib/retry-after';
import { RetryCountdown } from '@/components/auth/retry-countdown';
export function PasswordRecoveryForm() {
  useEffect(() => {
    // Passive URL hygiene only; AUTH-08 owns reading/consuming a reset token.
    const cleanUrl = () => {
      if (window.location.hash || window.location.search)
        window.history.replaceState(window.history.state, '', window.location.pathname);
    };
    cleanUrl();
    // An email can open this already-mounted page through same-document hash navigation.
    window.addEventListener('hashchange', cleanUrl);
    window.addEventListener('popstate', cleanUrl);
    return () => {
      window.removeEventListener('hashchange', cleanUrl);
      window.removeEventListener('popstate', cleanUrl);
    };
  }, []);
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const [emailError, setEmailError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const retry = useRetryCountdown(`recovery:${email.trim().toLowerCase()}`);
  function validateEmail(value: string) {
    setEmailError(authEmailSchema.safeParse({ email: value }).success ? '' : messages.invalidEmail);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy.current || retry.remaining > 0) return;
    const input = authEmailSchema.safeParse({ email });
    if (!input.success) {
      setEmailError(messages.invalidEmail);
      inputRef.current?.focus();
      return;
    }
    busy.current = true;
    setPending(true);
    setEmailError('');
    setMessage('');
    try {
      const response = await fetch('/api/v1/auth/password-recovery-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input.data),
        cache: 'no-store',
        signal: AbortSignal.timeout(20000),
      });
      if (response.ok) {
        const result = authEmailAcceptedSchema.safeParse(await response.json().catch(() => null));
        if (!result.success) throw new Error('Invalid recovery response');
        retry.start(retryAfterSeconds(response.headers.get('Retry-After'), result.data.retryAfter));
        setMessage(messages.recoveryAccepted);
      } else if (response.status === 429) {
        const result = (await response.json().catch(() => null)) as { retryAfter?: unknown } | null;
        retry.start(retryAfterSeconds(response.headers.get('Retry-After'), result?.retryAfter));
        setMessage(messages.requestLimited);
      } else setMessage(messages.recoveryFailed);
    } catch {
      setMessage(messages.connectionFailed);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <section className="mx-auto flex flex-col gap-6">
      <h1 className="text-3xl font-semibold">{messages.requestRecovery}</h1>
      <p className="leading-8 text-muted-foreground">{messages.recoveryMailHelp}</p>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4" aria-busy={pending}>
        <FieldGroup>
          <Field data-disabled={pending} data-invalid={Boolean(emailError)}>
            <FieldLabel htmlFor="email">{messages.email}</FieldLabel>
            <Input
              ref={inputRef}
              id="email"
              name="email"
              type="email"
              dir="ltr"
              autoComplete="email"
              inputMode="email"
              required
              value={email}
              onChange={(event) => {
                if (event.target.value.trim().toLowerCase() !== email.trim().toLowerCase())
                  setMessage('');
                setEmail(event.target.value);
                if (emailError) validateEmail(event.target.value);
              }}
              onBlur={(event) => validateEmail(event.target.value)}
              aria-invalid={Boolean(emailError)}
              aria-describedby={emailError ? 'email-error' : undefined}
              disabled={pending}
            />
            {emailError ? <FieldError id="email-error">{emailError}</FieldError> : null}
          </Field>
          <Button disabled={pending || retry.remaining > 0}>
            {pending ? messages.sending : messages.requestRecoveryEmail}
          </Button>
        </FieldGroup>
      </form>
      <RetryCountdown seconds={retry.remaining} />
      <div role="status" aria-live="polite">
        {message ? (
          <Alert role="presentation">
            <AlertDescription>{message}</AlertDescription>
          </Alert>
        ) : null}
      </div>
      <p className="text-sm leading-7 text-muted-foreground">{messages.accountAccessGuidance}</p>
      <Button asChild variant="link">
        <Link href="/signin">{messages.signin}</Link>
      </Button>
      <Link href="/signup" className="py-3 underline">
        {messages.signup}
      </Link>
    </section>
  );
}
