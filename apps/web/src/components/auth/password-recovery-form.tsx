'use client';
import { messages } from '@/locales/fa-IR';

import { useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field, FieldLabel, FieldGroup, FieldError } from '@/components/ui/field';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { authEmailSchema } from '@tender/contracts';
import { useRetryCountdown } from '@/hooks/use-retry-countdown';
import { requestPasswordRecovery } from '@/lib/auth-client';
import { retryAfterSeconds } from '@/lib/retry-after';
import { RetryCountdown } from '@/components/auth/retry-countdown';
import { useEmailConfirmation } from '@/hooks/use-email-confirmation';
import { FocusedAuthHeader } from './focused-auth-header';
import { EmailRequestConfirmation } from './email-request-confirmation';

export function PasswordRecoveryForm({
  backHref,
  backBusy,
}: {
  backHref: string;
  backBusy: boolean;
}) {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const [emailError, setEmailError] = useState('');
  const { accepted, setAccepted, emailInput, editEmail } = useEmailConfirmation();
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
      emailInput.current?.focus();
      return;
    }
    busy.current = true;
    setPending(true);
    setEmailError('');
    setMessage('');
    try {
      const result = await requestPasswordRecovery(input.data);
      switch (result.status) {
        case 'accepted':
        case 'rate-limited':
          retry.start(retryAfterSeconds(result.retryAfterHeader, result.retryAfter));
          if (result.status === 'accepted') setAccepted(true);
          else setMessage(messages.requestLimited);
          break;
        case 'failed':
          setMessage(messages.recoveryFailed);
          break;
        case 'connection-failed':
          setMessage(messages.connectionFailed);
          break;
      }
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  if (accepted)
    return (
      <>
        <FocusedAuthHeader
          title={messages.recoveryConfirmationTitle}
          backHref={backHref}
          busy={backBusy}
        />
        <EmailRequestConfirmation>
          <p className="text-sm leading-7 text-muted-foreground">{messages.recoveryAccepted}</p>
          <Button asChild>
            <Link href="/signin">{messages.recoveryReturnToSignin}</Link>
          </Button>
          <Button type="button" variant="outline" onClick={editEmail}>
            {messages.editOrRetryRecovery}
          </Button>
        </EmailRequestConfirmation>
      </>
    );
  return (
    <section className="flex flex-col gap-6">
      <FocusedAuthHeader title={messages.recoveryTitle} backHref={backHref} busy={backBusy} />
      <p className="text-sm leading-7 text-muted-foreground">{messages.resetReopen}</p>
      <h1 className="text-3xl font-semibold">{messages.requestRecovery}</h1>
      <p className="leading-8 text-muted-foreground">{messages.recoveryMailHelp}</p>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4" aria-busy={pending}>
        <FieldGroup>
          <Field data-disabled={pending} data-invalid={Boolean(emailError)}>
            <FieldLabel htmlFor="email">{messages.email}</FieldLabel>
            <Input
              ref={emailInput}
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
