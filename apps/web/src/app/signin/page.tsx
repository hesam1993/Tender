import { SigninForm } from '@/components/auth/signin-form';
export default function SigninPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center gap-6 px-6 py-12">
      <SigninForm />
    </main>
  );
}
