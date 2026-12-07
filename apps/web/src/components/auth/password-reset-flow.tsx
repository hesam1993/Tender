'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Eye, EyeOff } from 'lucide-react';
import {
  emailVerificationTokenSchema,
  passwordRequirements,
  passwordResetCheckResultSchema,
  passwordResetSchema,
  passwordResetResultSchema,
  authMessages,
} from '@tender/contracts';
import { messages } from '@/locales/fa-IR';
import { Button } from '@/components/ui/button';
import { Field, FieldLabel, FieldGroup, FieldError, FieldDescription } from '@/components/ui/field';
import {
  InputGroup,
  InputGroupInput,
  InputGroupAddon,
  InputGroupButton,
} from '@/components/ui/input-group';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { PasswordRecoveryForm } from './password-recovery-form';
import { FocusedAuthHeader } from './focused-auth-header';
import { recoveryNavigation } from '@/lib/auth-navigation';
import { signOutCoordinator } from '@/lib/sign-out-coordinator';
import { ResetCommittedLocallyBlocked } from '@/lib/sign-out-machine';
type View = 'request' | 'checking' | 'ready' | 'submitting' | 'success' | 'invalid' | 'unavailable';
function post(path: string, body: unknown, signal?: AbortSignal) {
  return fetch(`/api/v1/auth/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
    signal: signal ?? null,
  });
}
export function PasswordResetFlow() {
  const [view, setView] = useState<View>('checking');
  const [backHref, setBackHref] = useState('/signin');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [visible, setVisible] = useState(false);
  const [inFlight, setInFlight] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState('');
  const token = useRef('');
  const epoch = useRef(0);
  const busy = useRef(false);
  const inspection = useRef<AbortController | null>(null);
  const firstInput = useRef<HTMLInputElement>(null);
  const confirmationInput = useRef<HTMLInputElement>(null);
  function clearFields() {
    setPassword('');
    setConfirmation('');
    setVisible(false);
  }
  async function inspect(proof: string, identity: number) {
    inspection.current?.abort();
    const controller = new AbortController();
    inspection.current = controller;
    setView('checking');
    setMessage('');
    try {
      const response = await post(
        'password-reset-checks',
        { token: proof },
        AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
      );
      if (!response.ok) throw new Error('Inspection unavailable');
      const result = passwordResetCheckResultSchema.parse(await response.json());
      if (identity !== epoch.current) return;
      setView(result.valid ? 'ready' : 'invalid');
      if (!result.valid) token.current = '';
    } catch {
      if (identity === epoch.current) setView('unavailable');
    }
  }
  useEffect(() => {
    function discard() {
      epoch.current++;
      token.current = '';
      inspection.current?.abort();
      clearFields();
      setErrors({});
      setMessage('');
      setView('request');
    }
    let capturedUrl = '';
    function capture(event?: Event) {
      // A fragment navigation emits popstate then hashchange. The first handler scrubs
      // history; the paired hashchange must not replace its proof with a blank view.
      if (event instanceof HashChangeEvent && event.newURL === capturedUrl) return;
      capturedUrl = window.location.href;
      const fragment = window.location.hash.slice(1);
      const { href, backHref } = recoveryNavigation(window.location.search, Boolean(fragment));
      discard();
      setBackHref(backHref);
      if (href !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
        window.history.replaceState(window.history.state, '', href);
      }
      if (!fragment) return;
      const parsed = emailVerificationTokenSchema.safeParse(fragment);
      if (!parsed.success) {
        setView('invalid');
        return;
      }
      token.current = parsed.data;
      void inspect(parsed.data, epoch.current);
    }
    const resume = (event: PageTransitionEvent) => {
      if (event.persisted) discard();
    };
    let mounted = true;
    queueMicrotask(() => {
      if (mounted) capture();
    });
    window.addEventListener('hashchange', capture);
    window.addEventListener('popstate', capture);
    window.addEventListener('pagehide', discard);
    window.addEventListener('pageshow', resume);
    return () => {
      mounted = false;
      epoch.current++;
      token.current = '';
      inspection.current?.abort();
      window.removeEventListener('hashchange', capture);
      window.removeEventListener('popstate', capture);
      window.removeEventListener('pagehide', discard);
      window.removeEventListener('pageshow', resume);
    };
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy.current || view !== 'ready') return;
    const parsed = passwordResetSchema.safeParse({
      token: token.current,
      newPassword: password,
      confirmPassword: confirmation,
    });
    if (!parsed.success) {
      const fields: Record<string, string> = {};
      for (const issue of parsed.error.issues) fields[String(issue.path[0])] = issue.message;
      clearFields();
      setErrors(fields);
      if (fields.newPassword) firstInput.current?.focus();
      else confirmationInput.current?.focus();
      return;
    }
    const identity = epoch.current;
    busy.current = true;
    setInFlight(true);
    setView('submitting');
    setErrors({});
    setMessage('');
    // Inputs are cleared before any asynchronous work; only the bounded request closure holds them.
    clearFields();
    let sent = false;
    let waiting: ReturnType<typeof setTimeout> | undefined;
    try {
      const response = await signOutCoordinator.resetPassword(async () => {
        if (identity !== epoch.current) throw new Error('Reset view replaced');
        sent = true;
        waiting = setTimeout(() => {
          if (identity === epoch.current) setMessage(messages.resetWaiting);
        }, 20000);
        // Do not release the cookie mutex on a timeout while a response can still apply cookies.
        return post('password-resets', parsed.data);
      });
      if (identity !== epoch.current) return;
      if (!response.ok) throw new Error('Reset response unavailable');
      const result = passwordResetResultSchema.parse(await response.json());
      if (result.status === 'reset') {
        token.current = '';
        setView('success');
        setMessage(messages.resetSuccess);
      } else if (result.status === 'invalid') {
        token.current = '';
        setView('invalid');
      } else {
        setView('ready');
        setErrors({ newPassword: authMessages.passwordUnchanged });
        firstInput.current?.focus();
      }
    } catch (error) {
      if (identity !== epoch.current) return;
      if (error instanceof ResetCommittedLocallyBlocked) {
        token.current = '';
        setView('success');
        setMessage(messages.resetLocalFailure);
      } else {
        setView('ready');
        setMessage(sent ? messages.resetUncertain : messages.resetCoordinationFailure);
      }
    } finally {
      clearTimeout(waiting);
      busy.current = false;
      setInFlight(false);
    }
  }
  const header = (
    <FocusedAuthHeader
      title={messages.recoveryTitle}
      backHref={backHref}
      busy={view === 'checking' || view === 'submitting' || inFlight}
    />
  );
  if (view === 'request')
    return (
      <section className="flex flex-col gap-6">
        {header}
        <p className="text-sm leading-7 text-muted-foreground">{messages.resetReopen}</p>
        <PasswordRecoveryForm />
      </section>
    );
  return (
    <section className="flex flex-col gap-6">
      {header}
      <h1 className="text-3xl font-semibold">{messages.resetTitle}</h1>
      <div role="status" aria-live="polite">
        <Alert role="presentation">
          <AlertDescription>
            {view === 'checking'
              ? messages.checking
              : view === 'invalid'
                ? messages.resetInvalid
                : view === 'unavailable'
                  ? messages.resetUnavailable
                  : message || messages.resetHelp}
          </AlertDescription>
        </Alert>
      </div>
      {view === 'ready' || view === 'submitting' ? (
        <form noValidate onSubmit={submit} aria-busy={view === 'submitting'}>
          <FieldGroup>
            {(['newPassword', 'confirmPassword'] as const).map((name) => (
              <Field
                key={name}
                data-invalid={Boolean(errors[name])}
                data-disabled={view === 'submitting'}
              >
                <FieldLabel htmlFor={name}>
                  {name === 'newPassword' ? messages.newPassword : messages.confirmPassword}
                </FieldLabel>
                <InputGroup dir="ltr">
                  <InputGroupInput
                    id={name}
                    name={name}
                    ref={name === 'newPassword' ? firstInput : confirmationInput}
                    type={visible ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={name === 'newPassword' ? password : confirmation}
                    onChange={(event) => {
                      (name === 'newPassword' ? setPassword : setConfirmation)(event.target.value);
                      setErrors({});
                    }}
                    disabled={view === 'submitting'}
                    aria-invalid={Boolean(errors[name])}
                    aria-describedby={errors[name] ? `${name}-error` : 'password-policy'}
                  />
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton
                      type="button"
                      size="icon-sm"
                      disabled={view === 'submitting'}
                      onClick={() => setVisible(!visible)}
                      aria-label={visible ? messages.hidePassword : messages.showPassword}
                      aria-pressed={visible}
                    >
                      {visible ? <EyeOff /> : <Eye />}
                    </InputGroupButton>
                  </InputGroupAddon>
                </InputGroup>
                {errors[name] ? <FieldError id={`${name}-error`}>{errors[name]}</FieldError> : null}
              </Field>
            ))}
            <FieldDescription id="password-policy">{passwordRequirements}</FieldDescription>
            <Button disabled={view === 'submitting' || inFlight}>
              {view === 'submitting' ? messages.resetPending : messages.resetSubmit}
            </Button>
          </FieldGroup>
        </form>
      ) : null}
      {view === 'unavailable' ? (
        <Button onClick={() => void inspect(token.current, epoch.current)}>
          {messages.resetRetry}
        </Button>
      ) : null}
      {view !== 'checking' && view !== 'submitting' ? (
        <>
          <Button asChild variant="link">
            <Link href="/signin">{messages.signin}</Link>
          </Button>
          <Button
            variant="link"
            onClick={() => {
              epoch.current++;
              token.current = '';
              inspection.current?.abort();
              clearFields();
              setMessage('');
              setErrors({});
              setView('request');
            }}
          >
            {messages.requestRecoveryEmail}
          </Button>
        </>
      ) : null}
    </section>
  );
}
