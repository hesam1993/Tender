import { SessionSettings } from '@/components/auth/session-settings';
import { FocusedAuthLayout } from '@/components/auth/focused-auth-header';
export default function SessionsPage() {
  return (
    <FocusedAuthLayout>
      <SessionSettings />
    </FocusedAuthLayout>
  );
}
