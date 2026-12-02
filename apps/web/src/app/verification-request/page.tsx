'use client';
import { messages } from '@/locales/fa-IR';

import { useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field, FieldLabel, FieldGroup, FieldError } from '@/components/ui/field';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { authEmailSchema } from '@tender/contracts';
import { useAuthEmailRequest } from '@/hooks/use-auth-email-request';
import { RetryCountdown } from '@/components/auth/retry-countdown';
import { VerificationMailHelp } from '@/components/auth/verification-mail-help';
export default function VerificationRequestPage() {
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const emailRequest = useAuthEmailRequest(email, 'verification');
  const { pending } = emailRequest;
  const message = {
    idle: '',
    pending: '',
    accepted: messages.verificationAccepted,
    limited: messages.requestLimited,
    failed: messages.requestFailed,
    unavailable: messages.connectionFailed,
  }[emailRequest.status];
  function validateEmail(value: string) {
    setEmailError(authEmailSchema.safeParse({ email: value }).success ? '' : messages.invalidEmail);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (emailRequest.blocked) return;
    const input = authEmailSchema.safeParse({ email });
    if (!input.success) {
      setEmailError(messages.invalidEmail);
      inputRef.current?.focus();
      return;
    }
    setEmailError('');
    await emailRequest.submit('/api/v1/auth/verification-requests', input.data);
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center gap-6 px-6 py-12">
      <h1 className="text-3xl font-semibold">{messages.requestVerification}</h1>
      <VerificationMailHelp />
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
                  emailRequest.clearFeedback();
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
          <Button disabled={pending || emailRequest.remaining > 0}>
            {pending ? messages.sending : messages.requestFreshEmail}
          </Button>
        </FieldGroup>
      </form>
      <RetryCountdown seconds={emailRequest.remaining} />
      <div role="status">
        {message ? (
          <Alert role="presentation">
            <AlertDescription>{message}</AlertDescription>
          </Alert>
        ) : null}
      </div>
      <p className="text-sm leading-7 text-muted-foreground">{messages.accountAccessGuidance}</p>
      <Button asChild variant="link">
        <Link href="/password/reset">{messages.requestRecovery}</Link>
      </Button>
      <Button asChild variant="link">
        <Link href="/signin">{messages.signin}</Link>
      </Button>
      <Link href="/signup" className="py-3 underline">
        {messages.signup}
      </Link>
    </main>
  );
}
