'use client';
import { useState } from 'react';
import Link from 'next/link';
export default function VerifyEmailPage() {
  const [message, setMessage] = useState('برای تأیید نشانی ایمیل، ادامه را بزنید.');
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  async function verify() {
    if (pending) return;
    setPending(true);
    try {
      const token = window.location.hash.slice(1);
      const response = await fetch('/api/v1/auth/verify-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) throw new Error('request failed');
      const result = (await response.json()) as { verified: boolean };
      window.history.replaceState(null, '', '/verify-email');
      setDone(true);
      setMessage(
        result.verified
          ? 'ایمیل تأیید شد. برای ادامه وارد شوید.'
          : 'این پیوند معتبر نیست، استفاده شده یا با پیوند تازه جایگزین شده است. دوباره درخواست تأیید بدهید.',
      );
    } catch {
      setMessage('ارتباط برقرار نشد. دوباره تلاش کنید.');
    } finally {
      setPending(false);
    }
  }
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center gap-6 px-6 py-12">
      <h1 className="text-3xl font-semibold">تأیید ایمیل</h1>
      <p role="status" className="leading-8">
        {message}
      </p>
      {!done ? (
        <button
          onClick={() => void verify()}
          disabled={pending}
          className="min-h-12 rounded-lg bg-primary px-6 py-3 font-semibold"
        >
          {pending ? 'در حال بررسی…' : 'ادامه و تأیید ایمیل'}
        </button>
      ) : null}
      <Link href="/verification-request" className="py-3 underline">
        درخواست ایمیل تازه
      </Link>
      <Link href="/signin" className="py-3 underline">
        ورود
      </Link>
    </main>
  );
}
