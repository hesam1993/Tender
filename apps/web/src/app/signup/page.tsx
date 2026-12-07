import { SignupForm } from '@/components/auth/signup-form';
import { WelcomeLayout } from '@/components/auth/welcome-layout';

export default function SignupPage() {
  return (
    <WelcomeLayout linkHome>
      <SignupForm />
    </WelcomeLayout>
  );
}
