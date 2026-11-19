import { messages } from '@/locales/fa-IR';
import Link from 'next/link';
export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center gap-6 px-6 py-12">
      <p className="text-2xl font-bold">{messages.brand}</p>
      <h1 className="text-3xl font-semibold">{messages.welcomeTitle}</h1>
      <p className="text-muted-foreground">{messages.welcomeTagline}</p>
      <Link
        href="/signup"
        className="rounded-lg bg-primary px-6 py-3 text-center font-semibold text-primary-foreground"
      >
        {messages.signup}
      </Link>
      <p className="text-sm leading-7 text-muted-foreground">{messages.accountAccessGuidance}</p>
      <Link href="/password/reset" className="py-3 underline">
        {messages.requestRecovery}
      </Link>
      <Link href="/signin" className="py-3 underline">
        {messages.signin}
      </Link>
    </main>
  );
}
