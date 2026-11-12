'use client';
import { useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field, FieldLabel, FieldGroup, FieldError } from '@/components/ui/field';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { authAccepted, authEmailAcceptedSchema, authEmailSchema } from '@tender/contracts';
import { useRetryCountdown } from '@/hooks/use-retry-countdown';
import { retryAfterSeconds } from '@/lib/retry-after';
import { RetryCountdown } from '@/components/auth/retry-countdown';
export default function VerificationRequestPage() {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const [emailError, setEmailError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const retry = useRetryCountdown(email.trim().toLowerCase());
  function validateEmail(value: string) {
    setEmailError(
      authEmailSchema.safeParse({ email: value }).success ? '' : 'نشانی ایمیل معتبر وارد کنید.',
    );
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy.current || retry.remaining > 0) return;
    const input = authEmailSchema.safeParse({ email });
    if (!input.success) {
      setEmailError('نشانی ایمیل معتبر وارد کنید.');
      inputRef.current?.focus();
      return;
    }
    busy.current = true;
    setPending(true);
    setEmailError('');
    setMessage('');
    try {
      const response = await fetch('/api/v1/auth/verification-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input.data),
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
        setMessage(authAccepted.message);
      } else if (response.status === 429) {
        const result = (await response.json().catch(() => null)) as { retryAfter?: unknown } | null;
        retry.start(retryAfterSeconds(response.headers.get('Retry-After'), result?.retryAfter));
        setMessage('درخواست موقتاً محدود شده است.');
      } else setMessage('درخواست انجام نشد. دوباره تلاش کنید.');
    } catch {
      setMessage('ارتباط برقرار نشد. دوباره تلاش کنید.');
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center gap-6 px-6 py-12">
      <h1 className="text-3xl font-semibold">درخواست ایمیل تأیید</h1>
      <p className="leading-8">فقط جدیدترین پیوند معتبر است. ممکن است ایمیل قدیمی دیرتر برسد.</p>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4" aria-busy={pending}>
        <FieldGroup>
          <Field data-disabled={pending} data-invalid={Boolean(emailError)}>
            <FieldLabel htmlFor="email">ایمیل</FieldLabel>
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
            {pending ? 'در حال ارسال…' : 'درخواست ایمیل تازه'}
          </Button>
        </FieldGroup>
      </form>
      <RetryCountdown seconds={retry.remaining} />
      <div role="status">
        {message ? (
          <Alert role="presentation">
            <AlertDescription>{message}</AlertDescription>
          </Alert>
        ) : null}
      </div>
      <Link href="/signin" className="py-3 underline">
        ورود
      </Link>
      <Link href="/signup" className="py-3 underline">
        ساخت حساب
      </Link>
    </main>
  );
}
