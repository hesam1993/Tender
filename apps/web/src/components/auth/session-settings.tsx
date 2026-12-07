'use client';
import { useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type {
  SessionInventory,
  SessionSummary,
  SignOutContext,
  SessionRevocation,
} from '@tender/contracts';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { messages } from '@/locales/fa-IR';
import { SignOutNotice } from './sign-out-lifecycle';
import { FocusedAuthHeader } from './focused-auth-header';
import {
  loadCurrentAccount,
  listManagedSessions,
  revokeManagedSessions,
  signOutCoordinator,
  signOutStateEvent,
  SignOutBlocked,
  SessionManagementSessionChanged,
} from '@/lib/sign-out-coordinator';
import {
  sessionChannel,
  sessionInvalidatedEvent,
  setAccountIdentity,
} from '@/lib/session-lifecycle';

type Selection =
  { mode: 'current' } | { mode: 'others' } | { mode: 'one'; session: SessionSummary };
function deviceName(session: SessionSummary) {
  return messages.sessionDevice(
    messages.sessionDeviceNames[session.device],
    messages.sessionBrowserNames[session.browser],
  );
}
export function SessionSettings() {
  const [inventory, setInventory] = useState<SessionInventory | null>(null);
  const [context, setContext] = useState<SignOutContext | null>(null);
  const [status, setStatus] = useState<
    'loading' | 'ready' | 'unavailable' | 'unauthorized' | 'locked' | 'submitting'
  >('loading');
  const [selection, setSelection] = useState<Selection | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [navigating, startNavigation] = useTransition();
  const [message, setMessage] = useState('');
  const [cursor, setCursor] = useState<string | undefined>();
  const epoch = useRef(0),
    request = useRef<AbortController | null>(null),
    busy = useRef(false);
  const confirmButton = useRef<HTMLButtonElement | null>(null),
    trigger = useRef<HTMLButtonElement | null>(null);
  const restoreFocus = useRef(false);
  const router = useRouter();
  function hide() {
    epoch.current++;
    request.current?.abort();
    setInventory(null);
    setContext(null);
    setSelection(null);
  }
  async function load(after?: string, activity = false) {
    hide();
    const generation = epoch.current;
    const controller = new AbortController();
    request.current = controller;
    setStatus('loading');
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]);
    try {
      const actor = await loadCurrentAccount(activity, signal);
      if (!actor) {
        if (epoch.current === generation) {
          setAccountIdentity(null);
          setStatus('unauthorized');
        }
        return;
      }
      const result = await listManagedSessions(actor.context, after, signal);
      if (epoch.current !== generation || signal.aborted) return;
      setAccountIdentity({ userId: result.actor.userId, sessionId: result.actor.sessionId });
      setInventory(result);
      setContext(actor.context);
      setCursor(after);
      setStatus('ready');
    } catch (error) {
      if (epoch.current !== generation || controller.signal.aborted) return;
      setStatus(
        error instanceof SignOutBlocked
          ? 'locked'
          : error instanceof SessionManagementSessionChanged
            ? 'unauthorized'
            : 'unavailable',
      );
    }
  }
  function choose(value: Selection, button: HTMLButtonElement) {
    trigger.current = button;
    setSelection(value);
    setMessage('');
  }
  function cancel() {
    restoreFocus.current = true;
    setSelection(null);
  }
  async function confirm() {
    if (!selection || !context || busy.current) return;
    const selected = selection,
      actor = context;
    busy.current = true;
    hide();
    setMessage('');
    setStatus(selected.mode === 'current' ? 'locked' : 'submitting');
    const generation = epoch.current;
    try {
      if (selected.mode === 'current') {
        setSigningOut(true);
        await signOutCoordinator.begin(actor);
        startNavigation(() => router.replace('/signin'));
        return;
      }
      const target: SessionRevocation =
        selected.mode === 'others'
          ? { mode: 'others', expectedSessionId: actor.sessionId }
          : { mode: 'one', sessionId: selected.session.id, expectedSessionId: actor.sessionId };
      await revokeManagedSessions(target, actor);
      if (epoch.current !== generation) return;
      setMessage(
        selected.mode === 'others' ? messages.otherSessionsRevoked : messages.sessionRevoked,
      );
      await load();
    } catch (error) {
      if (epoch.current !== generation) return;
      setStatus(
        error instanceof SignOutBlocked
          ? 'locked'
          : error instanceof SessionManagementSessionChanged
            ? 'unauthorized'
            : 'unavailable',
      );
      if (selected.mode !== 'current')
        setMessage(
          error instanceof SessionManagementSessionChanged
            ? messages.sessionsChanged
            : messages.sessionRevocationUncertain,
        );
    } finally {
      busy.current = false;
      if (selected.mode === 'current') setSigningOut(false);
    }
  }
  useEffect(() => {
    if (selection) confirmButton.current?.focus();
    else if (restoreFocus.current) {
      restoreFocus.current = false;
      trigger.current?.focus();
    }
  }, [selection]);
  useEffect(() => {
    void load(undefined, true);
    const invalidate = () => {
      if (!busy.current) void load();
    };
    const visible = () => {
      if (document.visibilityState === 'visible') invalidate();
    };
    const lock = () => {
      const state = signOutCoordinator.status();
      if (['pending', 'storage-error', 'signed-out'].includes(state)) {
        hide();
        setStatus(state === 'signed-out' ? 'unauthorized' : 'locked');
      } else if (state === 'ready') {
        // Recovery enables an explicit authoritative retry; it never restores private data.
        setStatus((current) => (current === 'locked' ? 'unavailable' : current));
      }
    };
    const pageHide = () => {
      hide();
      setMessage('');
      setStatus('loading');
    };
    const channel = 'BroadcastChannel' in window ? new BroadcastChannel(sessionChannel) : null;
    if (channel) channel.onmessage = invalidate;
    window.addEventListener(sessionInvalidatedEvent, invalidate);
    window.addEventListener(signOutStateEvent, lock);
    window.addEventListener('focus', visible);
    window.addEventListener('pageshow', visible);
    window.addEventListener('pagehide', pageHide);
    document.addEventListener('visibilitychange', visible);
    return () => {
      epoch.current++;
      request.current?.abort();
      channel?.close();
      window.removeEventListener(sessionInvalidatedEvent, invalidate);
      window.removeEventListener(signOutStateEvent, lock);
      window.removeEventListener('focus', visible);
      window.removeEventListener('pageshow', visible);
      window.removeEventListener('pagehide', pageHide);
      document.removeEventListener('visibilitychange', visible);
    };
  }, []);
  function sessionItem(session: SessionSummary) {
    return (
      <li key={session.id} className="flex flex-col gap-3 rounded-lg border p-4">
        <h3 className="font-semibold">
          {session.current ? messages.currentSession : deviceName(session)}
        </h3>
        {session.current ? <p>{deviceName(session)}</p> : null}
        <p className="text-sm text-muted-foreground">
          {messages.sessionActivity(
            Math.max(0, Math.floor((Date.now() - Date.parse(session.lastActiveAt)) / 86400000)),
          )}
        </p>
        <Button
          variant="outline"
          disabled={!!selection}
          onClick={(event) =>
            choose(
              session.current ? { mode: 'current' } : { mode: 'one', session },
              event.currentTarget,
            )
          }
        >
          {session.current ? messages.revokeCurrentSession : messages.revokeSession}
        </Button>
      </li>
    );
  }
  return (
    <>
      <FocusedAuthHeader
        title={messages.sessionSettings}
        backHref="/account"
        backLabel={messages.backAccount}
        busy={signingOut || navigating}
        mainHeading
      />
      <p className="leading-8 text-muted-foreground">{messages.sessionsHelp}</p>
      <p className="text-sm leading-7 text-muted-foreground">{messages.sessionsActivityHelp}</p>
      <SignOutNotice />
      {message ? (
        <Alert role="status">
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      ) : null}
      {inventory && status === 'ready' ? (
        <>
          <ul className="flex flex-col gap-4">{sessionItem(inventory.current)}</ul>
          <h2 className="text-xl font-semibold">{messages.otherSessions}</h2>
          {inventory.sessions.length ? (
            <ul className="flex flex-col gap-4">{inventory.sessions.map(sessionItem)}</ul>
          ) : (
            <p>{cursor ? messages.noSessionsOnPage : messages.noOtherSessions}</p>
          )}
          <Button
            variant="outline"
            disabled={!!selection}
            onClick={(event) => choose({ mode: 'others' }, event.currentTarget)}
          >
            {messages.revokeOtherSessions}
          </Button>
          {selection ? (
            <section
              aria-labelledby="revoke-confirm-title"
              className="flex flex-col gap-4 rounded-lg border p-4"
            >
              <h2 id="revoke-confirm-title" className="text-lg font-semibold">
                {messages.revokeConfirm}
              </h2>
              <p>
                {selection.mode === 'current'
                  ? messages.revokeCurrentHelp
                  : selection.mode === 'others'
                    ? messages.revokeOthersHelp
                    : messages.revokeOneHelp}
              </p>
              {selection.mode === 'one' ? <p>{deviceName(selection.session)}</p> : null}
              <Button ref={confirmButton} variant="destructive" onClick={() => void confirm()}>
                {messages.confirm}
              </Button>
              <Button variant="outline" onClick={cancel}>
                {messages.cancel}
              </Button>
            </section>
          ) : null}
          <div className="flex flex-wrap gap-3">
            {inventory.nextCursor ? (
              <Button
                variant="outline"
                disabled={!!selection}
                onClick={() => void load(inventory.nextCursor!)}
              >
                {messages.sessionsNext}
              </Button>
            ) : null}
            {cursor ? (
              <Button variant="outline" disabled={!!selection} onClick={() => void load()}>
                {messages.sessionsFirst}
              </Button>
            ) : null}
          </div>
        </>
      ) : status !== 'locked' ? (
        <Alert role="status">
          <AlertDescription>
            {status === 'loading'
              ? messages.sessionsLoading
              : status === 'submitting'
                ? messages.revokingSession
                : status === 'unauthorized'
                  ? messages.sessionExpired
                  : messages.sessionsUnavailable}
          </AlertDescription>
        </Alert>
      ) : null}
      <Button
        disabled={
          status === 'loading' || status === 'submitting' || status === 'locked' || !!selection
        }
        onClick={() => {
          setMessage('');
          void load();
        }}
      >
        {messages.sessionsRefresh}
      </Button>
      {status === 'unauthorized' ? (
        <Button asChild variant="outline">
          <Link href="/signin">{messages.signin}</Link>
        </Button>
      ) : null}
    </>
  );
}
