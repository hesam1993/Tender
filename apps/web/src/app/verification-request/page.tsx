'use client';
import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field, FieldLabel, FieldGroup } from '@/components/ui/field';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { authAccepted, authEmailSchema } from '@tender/contracts';
export default function VerificationRequestPage() {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    const input = authEmailSchema.safeParse({ email });
    if (!input.success) {
      setMessage('نشانی ایمیل معتبر وارد کنید.');
      return;
    }
    setPending(true);
    try {
      const response = await fetch('/api/v1/auth/verification-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input.data),
        signal: AbortSignal.timeout(20000),
      });
      if (response.ok) setMessage(authAccepted.message);
      else if (response.status === 429) {
        const seconds = Number(response.headers.get('Retry-After'));
        setMessage(
          `لطفاً ${Number.isFinite(seconds) && seconds > 0 ? seconds.toLocaleString('fa-IR') : 'چند'} ثانیه بعد دوباره تلاش کنید.`,
        );
      } else setMessage('درخواست انجام نشد. دوباره تلاش کنید.');
    } catch {
      setMessage('ارتباط برقرار نشد. دوباره تلاش کنید.');
    } finally {
      setPending(false);
    }
  }
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center gap-6 px-6 py-12">
      <h1 className="text-3xl font-semibold">درخواست ایمیل تأیید</h1>
      <p className="leading-8">فقط جدیدترین پیوند معتبر است. ممکن است ایمیل قدیمی دیرتر برسد.</p>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4" aria-busy={pending}>
        <FieldGroup>
          <Field data-disabled={pending}>
            <FieldLabel htmlFor="email">ایمیل</FieldLabel>
            <Input
              id="email"
              name="email"
              type="email"
              dir="ltr"
              autoComplete="email"
              inputMode="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              disabled={pending}
            />
          </Field>
          <Button disabled={pending}>{pending ? 'در حال ارسال…' : 'درخواست ایمیل تازه'}</Button>
        </FieldGroup>
      </form>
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
