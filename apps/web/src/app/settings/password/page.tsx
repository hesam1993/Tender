import { PasswordChangeForm } from '@/components/auth/password-change-form';
import { FocusedAuthLayout } from '@/components/auth/focused-auth-header';

export default function PasswordSettingsPage() {
  return (
    <FocusedAuthLayout>
      <PasswordChangeForm />
    </FocusedAuthLayout>
  );
}
