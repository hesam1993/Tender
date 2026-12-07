import { WelcomeLayout } from '@/components/auth/welcome-layout';
import { Button } from '@/components/ui/button';
import { recoveryRequestHref } from '@/lib/auth-navigation';
import { messages } from '@/locales/fa-IR';
import Link from 'next/link';

export default function HomePage() {
  return (
    <WelcomeLayout>
      <div className="flex flex-col gap-4">
        <Button asChild>
          <Link href="/signup">{messages.signup}</Link>
        </Button>
        <p className="text-sm leading-7 text-muted-foreground">{messages.accountAccessGuidance}</p>
        <Button asChild variant="link" className="self-start px-0">
          <Link href={recoveryRequestHref('welcome')}>{messages.requestRecovery}</Link>
        </Button>
      </div>
    </WelcomeLayout>
  );
}
