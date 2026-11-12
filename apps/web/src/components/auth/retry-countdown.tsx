export function RetryCountdown({ seconds }: { seconds: number }) {
  if (seconds <= 0) return null;
  return (
    <p role="timer" aria-live="off" className="text-sm leading-7 text-muted-foreground">
      امکان درخواست دوباره تا {seconds.toLocaleString('fa-IR')} ثانیهٔ دیگر.
    </p>
  );
}
