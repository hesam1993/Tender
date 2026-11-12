'use client';
import { useRef, useState } from 'react';
import Link from 'next/link';
import { emailVerificationResultSchema, emailVerificationTokenSchema } from '@tender/contracts';
import { Button } from '@/components/ui/button';

type VerificationState = 'ready' | 'pending' | 'verified' | 'invalid' | 'unavailable';
const messages: Record<VerificationState, string> = {
  ready: 'برای تأیید نشانی ایمیل، ادامه را بزنید.',
  pending: 'در حال بررسی پیوند تأیید…',
  verified: 'ایمیل تأیید شد. ورود به حساب هنوز در دسترس نیست.',
  invalid:
    'این پیوند معتبر نیست، منقضی شده، استفاده شده یا با پیوند تازه جایگزین شده است. می‌توانید ایمیل تازه درخواست کنید. اگر ایمیل شما قبلاً تأیید شده است، نیاز به تأیید دوباره نیست. ورود به حساب هنوز در دسترس نیست.',
  unavailable: 'ارتباط برقرار نشد. تأیید ایمیل انجام‌شده فرض نمی‌شود؛ دوباره تلاش کنید.',
};

export default function VerifyEmailPage() {
  const [state, setState] = useState<VerificationState>('ready');
  const busy = useRef(false);
  const pending = state === 'pending';
  const done = state === 'verified' || state === 'invalid';
  function finish(result: 'verified' | 'invalid') {
    // Clear bearer material only after a definitive result; preserve it on failure.
    window.history.replaceState(null, '', '/verify-email');
    setState(result);
  }
  async function verify() {
    if (busy.current || done) return;
    const token = emailVerificationTokenSchema.safeParse(window.location.hash.slice(1));
    if (!token.success) {
      finish('invalid');
      return;
    }
    busy.current = true;
    setState('pending');
    try {
      const response = await fetch('/api/v1/auth/verify-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: token.data }),
        cache: 'no-store',
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) throw new Error('Verification request unavailable');
      const result = emailVerificationResultSchema.safeParse(await response.json());
      if (!result.success) throw new Error('Invalid verification response');
      finish(result.data.verified ? 'verified' : 'invalid');
    } catch {
      setState('unavailable');
    } finally {
      busy.current = false;
    }
  }
  return (
    <main
      className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center gap-6 px-6 py-12"
      aria-busy={pending}
    >
      <h1 className="text-3xl font-semibold">تأیید ایمیل</h1>
      <p role="status" aria-live="polite" className="leading-8">
        {messages[state]}
      </p>
      {!done ? (
        <Button type="button" onClick={() => void verify()} disabled={pending}>
          {pending
            ? 'در حال بررسی…'
            : state === 'unavailable'
              ? 'تلاش دوباره برای تأیید'
              : 'ادامه و تأیید ایمیل'}
        </Button>
      ) : null}
      {state !== 'verified' ? (
        <>
          <Button asChild variant="outline">
            <Link href="/verification-request">درخواست ایمیل تازه</Link>
          </Button>
        </>
      ) : null}
      <Button asChild variant="ghost">
        <Link href="/">بازگشت به صفحهٔ آغاز</Link>
      </Button>
    </main>
  );
}
