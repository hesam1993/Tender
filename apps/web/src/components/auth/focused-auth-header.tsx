import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { messages } from '@/locales/fa-IR';

type BackAction = { backHref: string; onBack?: never } | { onBack: () => void; backHref?: never };

export function FocusedAuthHeader({
  title,
  backHref,
  onBack,
  backLabel = messages.authBack,
  busy = false,
  mainHeading = false,
}: BackAction & {
  title: string;
  backLabel?: string;
  busy?: boolean;
  mainHeading?: boolean;
}) {
  const Title = mainHeading ? 'h1' : 'p';
  const action = (
    <>
      <ChevronRight aria-hidden="true" data-icon="inline-start" />
      {backLabel}
    </>
  );
  return (
    <header className="flex items-center gap-3">
      {busy || backHref === undefined ? (
        <Button type="button" variant="ghost" className="px-3" disabled={busy} onClick={onBack}>
          {action}
        </Button>
      ) : (
        <Button asChild variant="ghost" className="px-3">
          <Link href={backHref}>{action}</Link>
        </Button>
      )}
      <Title className="text-lg font-semibold">{title}</Title>
    </header>
  );
}

export function FocusedAuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col gap-6 px-6 pt-4 pb-12">
      {children}
    </main>
  );
}
