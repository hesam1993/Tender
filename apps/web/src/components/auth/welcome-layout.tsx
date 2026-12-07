import { Button } from '@/components/ui/button';
import { messages } from '@/locales/fa-IR';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { CourtArtwork } from './court-artwork';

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
        <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:mt-16 lg:self-start">
          <CourtArtwork />
        </div>
        <div className="min-w-0 lg:col-start-1">{children}</div>
      </main>
    </div>
  );
}
