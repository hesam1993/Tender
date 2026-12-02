import { PasswordChangeForm } from '@/components/auth/password-change-form';

export default function PasswordSettingsPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center gap-6 px-6 py-12">
      <PasswordChangeForm />
    </main>
  );
}
