import Link from 'next/link';
export default function SigninPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center gap-6 px-6 py-12">
      <h1 className="text-3xl font-semibold">ورود به تندر</h1>
      <p>
        ورود و بازیابی رمز عبور هنوز در این نسخه آماده نیست. پس از تأیید ایمیل، با آماده شدن بخش
        ورود می‌توانید ادامه دهید.
      </p>
      <Link href="/signup" className="underline">
        بازگشت به ساخت حساب
      </Link>
    </main>
  );
}
