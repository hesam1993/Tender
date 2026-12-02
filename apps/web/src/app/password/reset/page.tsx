import { PasswordResetFlow } from '@/components/auth/password-reset-flow';

export const dynamic = 'force-dynamic';

export default function PasswordRecoveryPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center gap-6 px-6 py-12">
      <PasswordResetFlow />
    </main>
  );
}
