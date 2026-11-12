'use client';
import { useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Eye, EyeOff } from 'lucide-react';
import {
  authAccepted,
  authEmailAcceptedSchema,
  passwordRequirements,
  signupSchema,
} from '@tender/contracts';
import { useRetryCountdown } from '@/hooks/use-retry-countdown';
import { retryAfterSeconds } from '@/lib/retry-after';
import { RetryCountdown } from './retry-countdown';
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
      else next[field] = field === 'email' ? 'نشانی ایمیل معتبر وارد کنید.' : passwordRequirements;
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
        ...(errors.email ? { email: 'نشانی ایمیل معتبر وارد کنید.' } : {}),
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
        setMessage(authAccepted.message);
      } else if (response.status === 429) {
        const result = (await response.json().catch(() => null)) as { retryAfter?: unknown } | null;
        retry.start(retryAfterSeconds(response.headers.get('Retry-After'), result?.retryAfter));
        setMessage('درخواست موقتاً محدود شده است.');
      } else setMessage('درخواست انجام نشد. ایمیل شما حفظ شده است؛ دوباره تلاش کنید.');
    } catch {
      setMessage('ارتباط برقرار نشد. اتصال اینترنت را بررسی و دوباره تلاش کنید.');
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
        <p className="text-2xl font-bold">تندر</p>
        <h1 className="text-3xl font-semibold">حساب خودت را بساز</h1>
        <p className="text-muted-foreground">هم‌بازی بعدی‌ات را پیدا کن. هم‌سطح تو، نزدیک تو.</p>
      </header>
      {!accepted ? (
        <form noValidate onSubmit={submit} aria-busy={pending}>
          <FieldGroup>
            <Field data-invalid={Boolean(fields.email)} data-disabled={pending}>
              <FieldLabel htmlFor="email">ایمیل</FieldLabel>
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
              <FieldLabel htmlFor="password">رمز عبور</FieldLabel>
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
                    aria-label={visible ? 'پنهان کردن رمز عبور' : 'نمایش رمز عبور'}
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
              {pending ? 'در حال ارسال…' : 'ساخت حساب'}
            </Button>
          </FieldGroup>
        </form>
      ) : (
        <div className="flex flex-col gap-4">
          <h2 className="text-xl font-semibold">ایمیل خود را بررسی کنید</h2>
          <p>
            ایمیل: <bdi>{email}</bdi>
          </p>
          <Button
            type="button"
            disabled={pending || retry.remaining > 0}
            onClick={() => void request('/api/v1/auth/verification-requests', { email })}
          >
            {pending ? 'در حال ارسال…' : 'درخواست دوبارهٔ ایمیل تأیید'}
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
            اصلاح نشانی ایمیل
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
        <Link href="/verification-request">درخواست ایمیل تأیید</Link>
      </Button>
      <p className="text-sm leading-7">
        حساب دارید؟{' '}
        <Link className="underline underline-offset-4" href="/signin">
          وارد شوید
        </Link>
      </p>
    </section>
  );
}
