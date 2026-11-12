import { messages } from '@/locales/fa-IR';
import Link from 'next/link';
export default function SigninPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center gap-6 px-6 py-12">
      <h1 className="text-3xl font-semibold">{messages.signinTitle}</h1>
      <p>{messages.signinUnavailable}</p>
      <Link href="/signup" className="underline">
        {messages.backToSignup}
      </Link>
    </main>
  );
}
