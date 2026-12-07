'use client';
import { messages } from '@/locales/fa-IR';

import { useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Eye, EyeOff } from 'lucide-react';
import { passwordRequirements, signupSchema } from '@tender/contracts';
import { useRetryCountdown } from '@/hooks/use-retry-countdown';
import { useEmailConfirmation } from '@/hooks/use-email-confirmation';
import { retryAfterSeconds } from '@/lib/retry-after';
import { recoveryRequestHref, signinEntryHref } from '@/lib/auth-navigation';
import { requestSignupEmail } from '@/lib/auth-client';
import { RetryCountdown } from './retry-countdown';
import { EmailRequestConfirmation } from './email-request-confirmation';
import { VerificationMailHelp } from './verification-mail-help';
import { FocusedAuthHeader, FocusedAuthLayout } from './focused-auth-header';
import { WelcomeLayout } from './welcome-layout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field, FieldLabel, FieldDescription, FieldError, FieldGroup } from '@/components/ui/field';
import {
  InputGroup,
  InputGroupInput,
  InputGroupAddon,
  InputGroupButton,
} from '@/components/ui/input-group';
import { Alert, AlertDescription } from '@/components/ui/alert';

export function SignupForm() {
  const [email, setEmail] = useState('');
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const { accepted, setAccepted, emailInput, editEmail } = useEmailConfirmation();
  const [message, setMessage] = useState('');
  const [fields, setFields] = useState<{ email?: string; password?: string }>({});
  const password = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const retry = useRetryCountdown(email.trim().toLowerCase());
  function validateField(field: 'email' | 'password', value: string) {
    const valid = signupSchema.shape[field].safeParse(value).success;
    setFields((current) => {
      const next = { ...current };
      if (valid) delete next[field];
      else next[field] = field === 'email' ? messages.invalidEmail : passwordRequirements;
      return next;
    });
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy.current) return;
    const parsed = signupSchema.safeParse({ email, password: password.current?.value ?? '' });
    if (!parsed.success) {
      const errors = parsed.error.flatten().fieldErrors;
      setFields({
        ...(errors.email ? { email: messages.invalidEmail } : {}),
        ...(errors.password ? { password: passwordRequirements } : {}),
      });
      if (errors.email) emailInput.current?.focus();
      else password.current?.focus();
      return;
    }
    await request('sign-up', parsed.data);
  }
  async function request(
    path: Parameters<typeof requestSignupEmail>[0],
    body: Parameters<typeof requestSignupEmail>[1],
  ) {
    if (busy.current || retry.remaining > 0) return;
    busy.current = true;
    setPending(true);
    setFields({});
    setMessage('');
    try {
      const result = await requestSignupEmail(path, body);
      switch (result.status) {
        case 'accepted':
        case 'rate-limited':
          retry.start(retryAfterSeconds(result.retryAfterHeader, result.retryAfter));
          if (result.status === 'rate-limited') setMessage(messages.requestLimited);
          else if (accepted) setMessage(messages.verificationResendAccepted);
          else setAccepted(true);
          break;
        case 'failed':
          setMessage(messages.signupFailed);
          break;
        case 'connection-failed':
          setMessage(messages.networkFailed);
          break;
      }
    } finally {
      if (password.current) password.current.value = '';
      setVisible(false);
      busy.current = false;
      setPending(false);
    }
  }
  const feedback = (
    <div role="status" aria-live="polite" className="empty:absolute">
      {message ? (
        <Alert role="presentation">
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
  if (accepted)
    return (
      <FocusedAuthLayout>
        <FocusedAuthHeader
          title={messages.signupConfirmationTitle}
          busy={pending}
          onBack={() => {
            setMessage('');
            editEmail();
          }}
        />
        <EmailRequestConfirmation>
          <p className="text-sm leading-7 text-muted-foreground">
            {messages.signupConfirmationAccepted}
          </p>
          <VerificationMailHelp />
          <p className="text-sm leading-7 text-muted-foreground">
            {messages.signupConfirmationNext}
          </p>
          <p className="break-all">
            {messages.emailPrefix} <bdi dir="ltr">{email}</bdi>
          </p>
          <Button
            type="button"
            disabled={pending || retry.remaining > 0}
            onClick={() => void request('verification-requests', { email })}
          >
            {pending ? messages.sending : messages.resendVerification}
          </Button>
          <RetryCountdown seconds={retry.remaining} />
          {feedback}
          <Button asChild variant="outline">
            <Link href={signinEntryHref('signup')}>{messages.signin}</Link>
          </Button>
        </EmailRequestConfirmation>
      </FocusedAuthLayout>
    );
  return (
    <WelcomeLayout linkHome signinHref={signinEntryHref('signup')}>
      <section className="flex flex-col gap-4">
        <form noValidate onSubmit={submit} aria-busy={pending} className="flex flex-col gap-4">
          <h2 className="text-2xl font-semibold">{messages.signupTitle}</h2>
          <FieldGroup>
            <Field data-invalid={Boolean(fields.email)} data-disabled={pending}>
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
                  setEmail(event.target.value);
                  if (fields.email) validateField('email', event.target.value);
                }}
                onBlur={(event) => validateField('email', event.target.value)}
                aria-invalid={Boolean(fields.email)}
                aria-describedby={fields.email ? 'email-error' : undefined}
                disabled={pending}
              />
              {fields.email ? <FieldError id="email-error">{fields.email}</FieldError> : null}
            </Field>
            <Field data-invalid={Boolean(fields.password)} data-disabled={pending}>
              <FieldLabel htmlFor="password">{messages.password}</FieldLabel>
              <FieldDescription id="password-help">{passwordRequirements}</FieldDescription>
              <InputGroup data-disabled={pending}>
                <InputGroupInput
                  ref={password}
                  id="password"
                  name="password"
                  type={visible ? 'text' : 'password'}
                  dir="ltr"
                  onBlur={(event) => validateField('password', event.target.value)}
                  onChange={(event) => {
                    if (fields.password) validateField('password', event.target.value);
                  }}
                  autoComplete="new-password"
                  required
                  aria-invalid={Boolean(fields.password)}
                  aria-describedby={`password-help${fields.password ? ' password-error' : ''}`}
                  disabled={pending}
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupButton
                    size="icon-sm"
                    onClick={() => setVisible((value) => !value)}
                    disabled={pending}
                    aria-label={visible ? messages.hidePassword : messages.showPassword}
                    aria-controls="password"
                    aria-pressed={visible}
                  >
                    {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                  </InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
              {fields.password ? (
                <FieldError id="password-error">{fields.password}</FieldError>
              ) : null}
            </Field>
            <Button type="submit" disabled={pending || retry.remaining > 0}>
              {pending ? messages.sending : messages.signup}
            </Button>
          </FieldGroup>
        </form>
        <RetryCountdown seconds={retry.remaining} />
        {feedback}
        <Button asChild variant="outline">
          <Link href={signinEntryHref('signup')}>{messages.signupReturningMember}</Link>
        </Button>
        <Button asChild variant="link" className="self-start">
          <Link href="/verification-request">{messages.requestVerification}</Link>
        </Button>
        <p className="text-sm leading-7 text-muted-foreground">{messages.accountAccessGuidance}</p>
        <Button asChild variant="link">
          <Link href={recoveryRequestHref('signup')}>{messages.requestRecovery}</Link>
        </Button>
      </section>
    </WelcomeLayout>
  );
}
