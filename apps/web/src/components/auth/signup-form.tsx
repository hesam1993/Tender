'use client';
import { messages } from '@/locales/fa-IR';

import { useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Eye, EyeOff } from 'lucide-react';
import { authEmailAcceptedSchema, passwordRequirements, signupSchema } from '@tender/contracts';
import { useRetryCountdown } from '@/hooks/use-retry-countdown';
import { retryAfterSeconds } from '@/lib/retry-after';
import { RetryCountdown } from './retry-countdown';
import { VerificationMailHelp } from './verification-mail-help';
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
  const [accepted, setAccepted] = useState(false);
  const [message, setMessage] = useState('');
  const [fields, setFields] = useState<{ email?: string; password?: string }>({});
  const password = useRef<HTMLInputElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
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
    await request('/api/v1/auth/sign-up', parsed.data);
  }
  async function request(path: string, body: object) {
    if (busy.current || retry.remaining > 0) return;
    busy.current = true;
    setPending(true);
    setFields({});
    setMessage('');
    try {
      const response = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        cache: 'no-store',
        signal: AbortSignal.timeout(20000),
      });
      if (response.ok) {
        const result = authEmailAcceptedSchema.safeParse(await response.json().catch(() => null));
        retry.start(
          retryAfterSeconds(
            response.headers.get('Retry-After'),
            result.success ? result.data.retryAfter : undefined,
          ),
        );
        setAccepted(true);
        setMessage(messages.verificationAccepted);
      } else if (response.status === 429) {
        const result = (await response.json().catch(() => null)) as { retryAfter?: unknown } | null;
        retry.start(retryAfterSeconds(response.headers.get('Retry-After'), result?.retryAfter));
        setMessage(messages.requestLimited);
      } else setMessage(messages.signupFailed);
    } catch {
      setMessage(messages.networkFailed);
    } finally {
      if (password.current) password.current.value = '';
      setVisible(false);
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <section className="flex flex-col gap-6">
      <header className="flex flex-col gap-3">
        <p className="text-2xl font-bold">{messages.brand}</p>
        <h1 className="text-3xl font-semibold">{messages.signupTitle}</h1>
        <p className="text-muted-foreground">{messages.signupTagline}</p>
      </header>
      {!accepted ? (
        <form noValidate onSubmit={submit} aria-busy={pending}>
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
      ) : (
        <div className="flex flex-col gap-4">
          <h2 className="text-xl font-semibold">{messages.checkEmail}</h2>
          <VerificationMailHelp />
          <p>
            {messages.emailPrefix} <bdi>{email}</bdi>
          </p>
          <Button
            type="button"
            disabled={pending || retry.remaining > 0}
            onClick={() => void request('/api/v1/auth/verification-requests', { email })}
          >
            {pending ? messages.sending : messages.resendVerification}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={pending}
            onClick={() => {
              setAccepted(false);
              setMessage('');
            }}
          >
            {messages.editEmail}
          </Button>
        </div>
      )}
      <RetryCountdown seconds={retry.remaining} />
      <div role="status" aria-live="polite">
        {message ? (
          <Alert role="presentation">
            <AlertDescription>{message}</AlertDescription>
          </Alert>
        ) : null}
      </div>
      <Button asChild variant="link" className="self-start">
        <Link href="/verification-request">{messages.requestVerification}</Link>
      </Button>
      <p className="text-sm leading-7 text-muted-foreground">{messages.accountAccessGuidance}</p>
      <Button asChild variant="link">
        <Link href="/password/reset">{messages.requestRecovery}</Link>
      </Button>
      <Button asChild variant="link">
        <Link href="/signin">{messages.signin}</Link>
      </Button>
    </section>
  );
}
