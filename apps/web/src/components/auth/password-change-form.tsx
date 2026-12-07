'use client';
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Eye, EyeOff } from 'lucide-react';
import {
  authMessages,
  passwordChangeSchema,
  passwordRequirements,
  type SignOutContext,
} from '@tender/contracts';
import { messages } from '@/locales/fa-IR';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Field, FieldLabel, FieldGroup, FieldError, FieldDescription } from '@/components/ui/field';
import {
  InputGroup,
  InputGroupInput,
  InputGroupAddon,
  InputGroupButton,
} from '@/components/ui/input-group';
import {
  loadCurrentAccount,
  changeCurrentPassword,
  signOutCoordinator,
  signOutStateEvent,
  SignOutBlocked,
} from '@/lib/sign-out-coordinator';
import {
  PasswordChangeSessionChanged,
  PasswordChangeCommittedBlocked,
} from '@/lib/sign-out-machine';
import {
  sessionChannel,
  sessionInvalidatedEvent,
  setAccountIdentity,
} from '@/lib/session-lifecycle';
import { SignOutNotice } from './sign-out-lifecycle';
import { FocusedAuthHeader } from './focused-auth-header';

type Values = { currentPassword: string; newPassword: string; confirmPassword: string };
const empty = (): Values => ({ currentPassword: '', newPassword: '', confirmPassword: '' });
export function PasswordChangeForm() {
  const [context, setContext] = useState<SignOutContext | null>(null);
  const [values, setValues] = useState(empty);
  const [errors, setErrors] = useState<Partial<Values>>({});
  const [visible, setVisible] = useState(false);
  const [status, setStatus] = useState<
    'loading' | 'ready' | 'submitting' | 'success' | 'unauthorized' | 'unavailable' | 'locked'
  >('loading');
  const [message, setMessage] = useState('');
  const terminal = useRef<'success' | 'blocked' | null>(null);
  const epoch = useRef(0),
    busy = useRef(false);
  const request = useRef<AbortController | null>(null);
  const inputs = useRef<Partial<Record<keyof Values, HTMLInputElement | null>>>({});
  const serverErrorFocus = useRef<keyof Values | null>(null);
  useLayoutEffect(() => {
    const field = serverErrorFocus.current;
    serverErrorFocus.current = null;
    if (status === 'ready' && field && errors[field]) inputs.current[field]?.focus();
  }, [errors, status]);

  function clear() {
    setValues(empty());
    setVisible(false);
  }
  async function load(activity = false, advisory = false) {
    if (advisory && terminal.current === 'blocked') {
      clear();
      return;
    }
    const preserveSuccess = advisory && terminal.current === 'success';
    if (!advisory) terminal.current = null;
    if (busy.current) {
      clear();
      return;
    }
    const generation = ++epoch.current;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    clear();
    setContext(null);
    setErrors({});
    setStatus('loading');
    if (!preserveSuccess) setMessage('');
    try {
      const result = await loadCurrentAccount(
        activity,
        AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
      );
      if (epoch.current !== generation || controller.signal.aborted) return;
      if (!result) {
        setAccountIdentity(null);
        setStatus('unauthorized');
        return;
      }
      setAccountIdentity({ userId: result.context.userId, sessionId: result.context.sessionId });
      setContext(result.context);
      setStatus(preserveSuccess ? 'success' : 'ready');
    } catch (error) {
      if (epoch.current === generation && !controller.signal.aborted)
        setStatus(error instanceof SignOutBlocked ? 'locked' : 'unavailable');
    }
  }
  useEffect(() => {
    void load(true);
    const invalidated = () => {
      clear();
      void load(false, true);
    };
    const visibleAgain = () => {
      if (document.visibilityState === 'visible') void load(false, true);
    };
    const hidden = () => {
      epoch.current++;
      request.current?.abort();
      clear();
      setContext(null);
      setStatus('loading');
    };
    const locked = () => {
      if (['pending', 'storage-error', 'signed-out'].includes(signOutCoordinator.status())) {
        clear();
        setContext(null);
        setStatus('locked');
      }
    };
    const channel = 'BroadcastChannel' in window ? new BroadcastChannel(sessionChannel) : null;
    if (channel) channel.onmessage = invalidated;
    window.addEventListener(sessionInvalidatedEvent, invalidated);
    window.addEventListener(signOutStateEvent, locked);
    window.addEventListener('focus', visibleAgain);
    document.addEventListener('visibilitychange', visibleAgain);
    window.addEventListener('pagehide', hidden);
    window.addEventListener('pageshow', visibleAgain);
    return () => {
      epoch.current++;
      request.current?.abort();
      channel?.close();
      window.removeEventListener(sessionInvalidatedEvent, invalidated);
      window.removeEventListener(signOutStateEvent, locked);
      window.removeEventListener('focus', visibleAgain);
      document.removeEventListener('visibilitychange', visibleAgain);
      window.removeEventListener('pagehide', hidden);
      window.removeEventListener('pageshow', visibleAgain);
    };
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy.current || status !== 'ready' || !context) return;
    const parsed = passwordChangeSchema.safeParse({
      ...values,
      expectedSessionId: context.sessionId,
    });
    if (!parsed.success || !values.currentPassword) {
      const fields: Partial<Values> = {};
      if (!values.currentPassword) fields.currentPassword = messages.passwordRequired;
      if (!parsed.success)
        for (const issue of parsed.error.issues)
          fields[issue.path[0] as keyof Values] = issue.message;
      setErrors(fields);
      clear();
      inputs.current[Object.keys(fields)[0] as keyof Values]?.focus();
      return;
    }
    const generation = epoch.current;
    const original = context;
    busy.current = true;
    setStatus('submitting');
    setErrors({});
    setMessage('');
    clear();
    let sent = false;
    const timer = setTimeout(() => {
      if (epoch.current === generation) setMessage(messages.resetWaiting);
    }, 20000);
    try {
      const result = await changeCurrentPassword(parsed.data, original, () => {
        sent = true;
      });
      if (epoch.current !== generation) return;
      if (result.status === 'changed') {
        terminal.current = 'success';
        setContext(result.context);
        setStatus('success');
        setMessage(messages.changeSuccess);
      } else if (result.status === 'session-changed') {
        terminal.current = 'blocked';
        setContext(null);
        setStatus('unavailable');
        setMessage(messages.changeSessionChanged);
      } else {
        const incorrectCurrent = result.status === 'incorrect-current';
        const field = incorrectCurrent ? 'currentPassword' : 'newPassword';
        serverErrorFocus.current = field;
        setStatus('ready');
        setErrors({
          [field]: incorrectCurrent ? messages.changeIncorrect : authMessages.passwordUnchanged,
        });
      }
    } catch (error) {
      if (epoch.current !== generation) return;
      terminal.current = 'blocked';
      setContext(null);
      setStatus(error instanceof SignOutBlocked ? 'locked' : 'unavailable');
      setMessage(
        error instanceof PasswordChangeCommittedBlocked
          ? messages.changeLocalFailure
          : error instanceof PasswordChangeSessionChanged
            ? messages.changeSessionChanged
            : sent
              ? messages.changeUncertain
              : messages.resetCoordinationFailure,
      );
    } finally {
      clearTimeout(timer);
      busy.current = false;
      if (epoch.current !== generation) void load();
    }
  }
  const fields = [
    ['currentPassword', messages.currentPassword, 'current-password'],
    ['newPassword', messages.newPassword, 'new-password'],
    ['confirmPassword', messages.confirmPassword, 'new-password'],
  ] as const;
  return (
    <>
      <FocusedAuthHeader
        title={messages.changePassword}
        backHref="/account"
        backLabel={messages.backAccount}
        mainHeading
      />
      <p className="leading-8 text-muted-foreground">{messages.changeHelp}</p>
      <SignOutNotice />
      {message || !['ready', 'submitting'].includes(status) ? (
        <Alert role="status">
          <AlertDescription>
            {message ||
              (status === 'loading'
                ? messages.accountLoading
                : status === 'unauthorized'
                  ? messages.sessionExpired
                  : messages.sessionUnavailable)}
          </AlertDescription>
        </Alert>
      ) : null}
      {context && (status === 'ready' || status === 'submitting') ? (
        <form onSubmit={submit} noValidate aria-busy={status === 'submitting'}>
          <FieldGroup>
            {fields.map(([name, label, autocomplete]) => (
              <Field
                key={name}
                data-invalid={!!errors[name]}
                data-disabled={status === 'submitting'}
              >
                <FieldLabel htmlFor={name}>{label}</FieldLabel>
                <InputGroup>
                  <InputGroupInput
                    id={name}
                    name={name}
                    ref={(element) => {
                      inputs.current[name] = element;
                    }}
                    dir="ltr"
                    type={visible ? 'text' : 'password'}
                    autoComplete={autocomplete}
                    value={values[name]}
                    onChange={(event) => {
                      setValues((previous) => ({ ...previous, [name]: event.target.value }));
                      setErrors((previous) => ({ ...previous, [name]: undefined }));
                    }}
                    disabled={status === 'submitting'}
                    aria-invalid={!!errors[name]}
                    aria-describedby={
                      errors[name]
                        ? `${name}-error`
                        : name !== 'currentPassword'
                          ? 'change-policy'
                          : undefined
                    }
                  />
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton
                      type="button"
                      size="icon-xs"
                      onClick={() => setVisible((value) => !value)}
                      aria-label={visible ? messages.hidePassword : messages.showPassword}
                      aria-pressed={visible}
                      disabled={status === 'submitting'}
                    >
                      {visible ? <EyeOff /> : <Eye />}
                    </InputGroupButton>
                  </InputGroupAddon>
                </InputGroup>
                {errors[name] ? <FieldError id={`${name}-error`}>{errors[name]}</FieldError> : null}
              </Field>
            ))}
            <FieldDescription id="change-policy">{passwordRequirements}</FieldDescription>
            <Button type="submit" disabled={status === 'submitting'}>
              {status === 'submitting' ? messages.resetPending : messages.resetSubmit}
            </Button>
          </FieldGroup>
        </form>
      ) : null}
      {['unavailable', 'unauthorized', 'locked'].includes(status) ? (
        <>
          <Button onClick={() => void load()}>{messages.refreshAccount}</Button>
          <Button asChild variant="outline">
            <Link href="/signin">{messages.signin}</Link>
          </Button>
        </>
      ) : null}
    </>
  );
}
