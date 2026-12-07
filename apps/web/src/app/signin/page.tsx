import { SigninForm } from '@/components/auth/signin-form';
import { FocusedAuthLayout } from '@/components/auth/focused-auth-header';

export default async function SigninPage({ searchParams }: PageProps<'/signin'>) {
  const { from, reason } = await searchParams;
  const recovering = (Array.isArray(reason) ? reason[0] : reason) === 'session';
  let backHref = '/';
  if (!recovering && from === 'signup') backHref = '/signup';
  if (!recovering && from === 'verification') backHref = '/verification-request';
  return (
    <FocusedAuthLayout>
      <SigninForm backHref={backHref} recovering={recovering} />
    </FocusedAuthLayout>
  );
}
