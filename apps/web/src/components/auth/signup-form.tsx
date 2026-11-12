'use client';
import { useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { authAccepted, passwordRequirements, signupSchema } from '@tender/contracts';

// Native controls pending official shadcn generation (registry unavailable in this environment).
const control =
  'h-12 w-full rounded-lg border border-input bg-background px-3 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';
const action =
  'min-h-12 rounded-lg bg-primary px-6 py-3 font-semibold text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60';
export function SignupForm() {
  const [email, setEmail] = useState('');
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [message, setMessage] = useState('');
  const [fields, setFields] = useState<{ email?: string; password?: string }>({});
  const password = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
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
      return;
    }
    await request('/api/v1/auth/sign-up', parsed.data);
  }
  async function request(path: string, body: object) {
    if (busy.current) return;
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
        setAccepted(true);
        setMessage(authAccepted.message);
      } else if (response.status === 429) {
        const seconds = Number(response.headers.get('Retry-After'));
        setMessage(
          `لطفاً ${Number.isFinite(seconds) && seconds > 0 ? seconds.toLocaleString('fa-IR') : 'چند'} ثانیه بعد دوباره تلاش کنید.`,
        );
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
        <form noValidate onSubmit={submit} className="flex flex-col gap-5" aria-busy={pending}>
          <div className="flex flex-col gap-2">
            <label htmlFor="email">ایمیل</label>
            <input
              id="email"
              name="email"
              type="email"
              dir="ltr"
              autoComplete="email"
              inputMode="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className={control}
              aria-invalid={Boolean(fields.email)}
              aria-describedby={fields.email ? 'email-error' : undefined}
              disabled={pending}
            />
            {fields.email ? (
              <p id="email-error" role="alert">
                {fields.email}
              </p>
            ) : null}
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="password">رمز عبور</label>
            <p id="password-help" className="text-sm leading-7 text-muted-foreground">
              {passwordRequirements}
            </p>
            <input
              ref={password}
              id="password"
              name="password"
              type={visible ? 'text' : 'password'}
              dir="ltr"
              autoComplete="new-password"
              required
              className={control}
              aria-invalid={Boolean(fields.password)}
              aria-describedby={`password-help${fields.password ? ' password-error' : ''}`}
              disabled={pending}
            />
            <button
              type="button"
              className="min-h-12 self-start rounded-lg px-3 underline focus-visible:outline-2 focus-visible:outline-ring"
              onClick={() => setVisible((value) => !value)}
              aria-controls="password"
              aria-pressed={visible}
            >
              {visible ? 'پنهان کردن رمز عبور' : 'نمایش رمز عبور'}
            </button>
            {fields.password ? (
              <p id="password-error" role="alert">
                {fields.password}
              </p>
            ) : null}
          </div>
          <button type="submit" disabled={pending} className={action}>
            {pending ? 'در حال ارسال…' : 'ساخت حساب'}
          </button>
        </form>
      ) : (
        <div className="flex flex-col gap-4">
          <h2 className="text-xl font-semibold">ایمیل خود را بررسی کنید</h2>
          <p>
            ایمیل: <bdi>{email}</bdi>
          </p>
          <button
            type="button"
            className={action}
            disabled={pending}
            onClick={() => void request('/api/v1/auth/verification-requests', { email })}
          >
            {pending ? 'در حال ارسال…' : 'درخواست دوبارهٔ ایمیل تأیید'}
          </button>
          <button
            type="button"
            className="min-h-12 underline"
            disabled={pending}
            onClick={() => {
              setAccepted(false);
              setMessage('');
            }}
          >
            اصلاح نشانی ایمیل
          </button>
        </div>
      )}
      <p role="status" aria-live="polite" className="leading-8">
        {message}
      </p>
      <Link className="min-h-12 py-3 underline" href="/verification-request">
        درخواست ایمیل تأیید
      </Link>
      <p className="text-sm leading-7">
        حساب دارید؟{' '}
        <Link className="underline underline-offset-4" href="/signin">
          وارد شوید
        </Link>
      </p>
    </section>
  );
}
