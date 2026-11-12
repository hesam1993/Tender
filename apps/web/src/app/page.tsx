import Link from 'next/link';
export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center gap-6 px-6 py-12">
      <p className="text-2xl font-bold">تندر</p>
      <h1 className="text-3xl font-semibold">هم‌بازی بعدی‌ات را پیدا کن.</h1>
      <p className="text-muted-foreground">هم‌سطح تو، نزدیک تو.</p>
      <Link
        href="/signup"
        className="rounded-lg bg-primary px-6 py-3 text-center font-semibold text-primary-foreground"
      >
        ساخت حساب
      </Link>
      <Link href="/signin" className="py-3 text-center underline">
        ورود
      </Link>
    </main>
  );
}
