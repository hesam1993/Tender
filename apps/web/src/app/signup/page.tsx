import { SignupForm } from '@/components/auth/signup-form';
import { WelcomeLayout } from '@/components/auth/welcome-layout';
import { signinEntryHref } from '@/lib/auth-navigation';

export default function SignupPage() {
  return (
    <WelcomeLayout linkHome signinHref={signinEntryHref('signup')}>
      <SignupForm />
    </WelcomeLayout>
  );
}
