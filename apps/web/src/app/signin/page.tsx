import { SigninForm } from '@/components/auth/signin-form';
import { FocusedAuthLayout } from '@/components/auth/focused-auth-header';
import { signinNavigation } from '@/lib/auth-navigation';

export default async function SigninPage({ searchParams }: PageProps<'/signin'>) {
  const { from, reason } = await searchParams;
  return (
    <FocusedAuthLayout>
      <SigninForm {...signinNavigation(from, reason)} />
    </FocusedAuthLayout>
  );
}
