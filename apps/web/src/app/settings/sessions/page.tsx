import { SessionSettings } from '@/components/auth/session-settings';
export default function SessionsPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col gap-6 px-6 py-12">
      <SessionSettings />
    </main>
  );
}
