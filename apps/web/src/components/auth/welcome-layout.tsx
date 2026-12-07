import { Button } from '@/components/ui/button';
import { messages } from '@/locales/fa-IR';
import Link from 'next/link';
import type { ReactNode } from 'react';

export function WelcomeLayout({
  children,
  linkHome = false,
  signinHref = '/signin',
}: {
  children: ReactNode;
  linkHome?: boolean;
  signinHref?: string;
}) {
  return (
    <div className="mx-auto max-w-lg px-6 lg:max-w-7xl lg:px-12">
      <header className="flex items-center justify-between gap-4 py-4">
        <div className="text-2xl font-bold">
          {linkHome ? (
            <Link
              href="/"
              className="inline-flex min-h-12 items-center rounded-lg focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              {messages.brand}
            </Link>
          ) : (
            messages.brand
          )}
        </div>
        <Button asChild variant="ghost">
          <Link href={signinHref}>{messages.signin}</Link>
        </Button>
      </header>

      <main className="grid gap-8 pt-6 pb-12 lg:grid-cols-2 lg:grid-rows-[auto_1fr] lg:gap-x-16 lg:pt-12">
        <div className="flex min-w-0 flex-col gap-3">
          <h1 className="text-welcome-mobile lg:text-welcome-desktop text-balance">
            {messages.welcomeTitle}
          </h1>
          <p className="text-muted-foreground">{messages.welcomeTagline}</p>
        </div>
        <svg
          data-slot="tennis-court"
          aria-hidden="true"
          viewBox="0 0 342 146"
          className="block h-auto w-full rounded-xl lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:mt-16 lg:self-start"
        >
          <rect width="342" height="146" className="fill-court" />
          <path
            d="M24 18h294v110H24z M63 18v110 M279 18v110 M24 47h294 M24 99h294 M171 47v52"
            fill="none"
            className="stroke-court-line"
            strokeWidth="1.5"
          />
          <path d="M12 74h318" fill="none" className="stroke-background" strokeWidth="2" />
          <circle cx="263" cy="111" r="13" className="fill-primary" />
        </svg>
        <div className="min-w-0 lg:col-start-1">{children}</div>
      </main>
    </div>
  );
}
