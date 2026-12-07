'use client';
import { useEffect, useRef, type ReactNode } from 'react';
import { messages } from '@/locales/fa-IR';
import { CourtArtwork } from './court-artwork';

export function EmailRequestConfirmation({ children }: { children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  return (
    <section className="flex flex-col gap-4">
      <CourtArtwork />
      <h1 ref={heading} tabIndex={-1} className="mt-4 text-2xl font-semibold">
        {messages.checkEmail}
      </h1>
      {children}
    </section>
  );
}
