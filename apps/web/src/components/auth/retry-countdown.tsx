import { messages } from '@/locales/fa-IR';
export function RetryCountdown({ seconds }: { seconds: number }) {
  if (seconds <= 0) return null;
  return (
    <p role="timer" aria-live="off" className="text-sm leading-7 text-muted-foreground">
      {messages.retryCountdown(seconds)}
    </p>
  );
}
