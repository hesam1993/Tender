'use client';
import { useRef, useState, useTransition, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Eye, EyeOff } from 'lucide-react';
import { allowedReturnTarget, authEmailSchema, signInResultSchema } from '@tender/contracts';
import { messages } from '@/locales/fa-IR';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field, FieldGroup, FieldLabel, FieldError } from '@/components/ui/field';
import {
  InputGroup,
  InputGroupInput,
  InputGroupAddon,
  InputGroupButton,
} from '@/components/ui/input-group';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { RetryCountdown } from './retry-countdown';
import { useRetryCountdown } from '@/hooks/use-retry-countdown';
import { retryAfterSeconds } from '@/lib/retry-after';
import { recoveryRequestHref } from '@/lib/auth-navigation';
import { announceSessionChange } from '@/lib/session-lifecycle';
import { signOutCoordinator, SignOutBlocked } from '@/lib/sign-out-coordinator';
import { SignOutNotice, useSignOutStatus } from './sign-out-lifecycle';
import { FocusedAuthHeader } from './focused-auth-header';

export function SigninForm({ backHref, recovering }: { backHref: string; recovering: boolean }) {
  const [email, setEmail] = useState('');
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [navigating, startNavigation] = useTransition();
  const [message, setMessage] = useState('');
  const [invalid, setInvalid] = useState(false);
  const emailInput = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  // A changed address must not bypass either the shared IP wait or known address cooldown.
  const retry = useRetryCountdown('sign-in');
  const router = useRouter();
  const signOutStatus = useSignOutStatus();
  const locked = ['checking', 'pending', 'storage-error'].includes(signOutStatus);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy.current || navigating || retry.remaining > 0 || locked) return;
    const parsed = authEmailSchema.safeParse({ email });
    if (!parsed.success) {
      setInvalid(true);
      emailInput.current?.focus();
      return;
    }
    if (!password.current?.value) {
      setMessage(messages.passwordRequired);
      password.current?.focus();
      return;
    }
    busy.current = true;
    setPending(true);
    setMessage('');
    setInvalid(false);
    try {
      const returnTo = allowedReturnTarget(
        new URLSearchParams(window.location.search).get('returnTo'),
        window.location.origin,
      );
      const response = await signOutCoordinator.signIn(() =>
        fetch('/api/v1/auth/sign-in', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          cache: 'no-store',
          body: JSON.stringify({
            ...parsed.data,
            password: password.current?.value ?? '',
            returnTo,
          }),
          signal: AbortSignal.timeout(20000),
        }),
      );
      if (response.status === 429) {
        const result = await response.json().catch(() => null);
        retry.start(retryAfterSeconds(response.headers.get('Retry-After'), result?.retryAfter));
        setMessage(messages.requestLimited);
        return;
      }
      if (response.status === 401) {
        setMessage(messages.invalidCredentials);
        return;
      }
      if (!response.ok) throw new Error('Sign-in unavailable');
      const result = signInResultSchema.parse(await response.json());
      if (result.status === 'verification-required') {
        setMessage(messages.signinVerificationRequired);
        return;
      }
      announceSessionChange();
      const destination = allowedReturnTarget(result.destination, window.location.origin);
      startNavigation(() => router.replace(destination));
    } catch (error) {
      if (!(error instanceof SignOutBlocked)) setMessage(messages.connectionFailed);
    } finally {
      if (password.current) password.current.value = '';
      setVisible(false);
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <section className="flex flex-col gap-6">
      <FocusedAuthHeader title={messages.signin} backHref={backHref} busy={pending || navigating} />
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">{messages.signinTitle}</h1>
        <p className="text-sm text-muted-foreground">{messages.signinHelp}</p>
      </div>
      <SignOutNotice />
      {recovering && !locked ? (
        <p className="leading-8 text-muted-foreground">{messages.sessionRecovery}</p>
      ) : null}
      <form noValidate onSubmit={submit} aria-busy={pending}>
        <FieldGroup>
          <Field data-invalid={invalid} data-disabled={pending || locked}>
            <FieldLabel htmlFor="email">{messages.email}</FieldLabel>
            <Input
              ref={emailInput}
              id="email"
              name="email"
              type="email"
              dir="ltr"
              autoComplete="username"
              required
              disabled={pending || locked}
              value={email}
              aria-invalid={invalid}
              aria-describedby={invalid ? 'email-error' : undefined}
              onChange={(event) => {
                setEmail(event.target.value);
                setInvalid(false);
                setMessage('');
              }}
              onBlur={() => setInvalid(!authEmailSchema.safeParse({ email }).success)}
            />
            {invalid ? <FieldError id="email-error">{messages.invalidEmail}</FieldError> : null}
          </Field>
          <Field data-disabled={pending || locked}>
            <FieldLabel htmlFor="password">{messages.password}</FieldLabel>
            <InputGroup data-disabled={pending || locked}>
              <InputGroupInput
                ref={password}
                id="password"
                name="password"
                type={visible ? 'text' : 'password'}
                dir="ltr"
                autoComplete="current-password"
                required
                disabled={pending || locked}
              />
              <InputGroupAddon align="inline-end">
                <InputGroupButton
                  size="icon-sm"
                  disabled={pending || locked}
                  onClick={() => setVisible((value) => !value)}
                  aria-label={visible ? messages.hidePassword : messages.showPassword}
                  aria-controls="password"
                  aria-pressed={visible}
                >
                  {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
          </Field>
          <Button type="submit" disabled={pending || locked || retry.remaining > 0}>
            {pending ? messages.signingIn : messages.signin}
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
      {message === messages.signinVerificationRequired ? (
        <Button asChild variant="outline">
          <Link href="/verification-request">{messages.requestVerification}</Link>
        </Button>
      ) : null}
      <Button asChild variant="outline">
        <Link href={recoveryRequestHref(recovering ? 'session-signin' : 'signin')}>
          {messages.signinRecovery}
        </Link>
      </Button>
      <Button asChild variant="link">
        <Link href="/signup">{messages.signup}</Link>
      </Button>
    </section>
  );
}
