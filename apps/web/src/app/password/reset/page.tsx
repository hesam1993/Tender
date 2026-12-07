import { PasswordResetFlow } from '@/components/auth/password-reset-flow';
import { FocusedAuthLayout } from '@/components/auth/focused-auth-header';

export const dynamic = 'force-dynamic';

export default function PasswordRecoveryPage() {
  return (
    <FocusedAuthLayout>
      <PasswordResetFlow />
    </FocusedAuthLayout>
  );
}
