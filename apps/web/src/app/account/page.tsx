'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { CurrentAccount, PlayerProfile, SignOutContext } from '@tender/contracts';
import { messages } from '@/locales/fa-IR';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  sessionChannel,
  sessionInvalidatedEvent,
  setAccountIdentity,
} from '@/lib/session-lifecycle';
import {
  loadCurrentAccount,
  signOutCoordinator,
  SignOutBlocked,
  signOutStateEvent,
} from '@/lib/sign-out-coordinator';
import { ProfilePhotoEditor } from '@/components/profile/profile-photo-editor';
import { PlayerIdentityEditor } from '@/components/profile/player-identity-editor';
import { ProfileLocationEditor } from '@/components/profile/profile-location-editor';
import { ProfilePlayingLevelEditor } from '@/components/profile/profile-playing-level-editor';
import { ProfilePlayingGoalsEditor } from '@/components/profile/profile-playing-goals-editor';
import { ProfileWeeklyAvailabilityEditor } from '@/components/profile/profile-weekly-availability-editor';
import { ProfilePreferredVenuesEditor } from '@/components/profile/profile-preferred-venues-editor';
import { ProfileAboutMeEditor } from '@/components/profile/profile-about-me-editor';
import { SignOutNotice } from '@/components/auth/sign-out-lifecycle';
import { sessionRecoverySignin } from '@/lib/auth-navigation';

type ObservedProfile = { sessionId: string; profile: PlayerProfile };

export default function AccountPage() {
  const [account, setAccount] = useState<CurrentAccount | null>(null);
  const [profileSessionId, setProfileSessionId] = useState<string | null>(null);
  const [profileState, setProfileState] = useState<ObservedProfile | null>(null);
  const [locationEditorSession, setLocationEditorSession] = useState<string | null>(null);
  const observedProfile = useRef<ObservedProfile | null>(null);
  const [relatedVersion, setRelatedVersion] = useState<{
    sessionId: string;
    from: number;
    to: number;
  } | null>(null);
  const [avatar, setAvatar] = useState<{ sessionId: string; url: string } | null>(null);
  const reportAvatar = useCallback((sessionId: string, url: string | null) => {
    setAvatar((previous) =>
      url ? { sessionId, url } : previous?.sessionId === sessionId ? null : previous,
    );
  }, []);
  const [context, setContext] = useState<SignOutContext | null>(null);
  const [status, setStatus] = useState<
    'loading' | 'ready' | 'unauthorized' | 'reauthenticate' | 'unavailable' | 'locked'
  >('loading');
  const generation = useRef(0);
  const request = useRef<AbortController | null>(null);
  const router = useRouter();
  function hide() {
    generation.current++;
    request.current?.abort();
    setAccount(null);
    setContext(null);
  }
  async function load(activity = false) {
    hide();
    const current = generation.current;
    const controller = new AbortController();
    request.current = controller;
    setStatus('loading');
    try {
      const result = await loadCurrentAccount(
        activity,
        AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
      );
      if (current !== generation.current || controller.signal.aborted) return;
      if (!result) {
        setProfileSessionId(null);
        setAccountIdentity(null);
        setStatus('reauthenticate');
        return;
      }
      setAccountIdentity({ userId: result.account.user.id, sessionId: result.account.session.id });
      setProfileSessionId(result.account.session.id);
      setAccount(result.account);
      setContext(result.context);
      setStatus('ready');
    } catch (error) {
      if (current === generation.current && !controller.signal.aborted) {
        if (error instanceof SignOutBlocked) {
          setProfileSessionId(null);
          setAccountIdentity(null);
          setStatus(signOutCoordinator.status() === 'signed-out' ? 'unauthorized' : 'locked');
        } else setStatus('unavailable');
      }
    }
  }
  function editorSessionChanged() {
    setProfileSessionId(null);
    void load();
  }
  async function logout() {
    if (!context) return;
    const origin = context;
    setProfileSessionId(null);
    hide();
    setStatus('locked');
    try {
      await signOutCoordinator.begin(origin);
      router.replace('/signin');
    } catch {
      /* Pending lock and visible feedback remain authoritative. */
    }
  }
  useEffect(() => {
    void load(true);
    const invalidate = () => {
      // Hide while checking the session and keep the draft if this session is still valid.
      setAccountIdentity(null);
      void load();
    };
    const visible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    const lockChanged = () => {
      const state = signOutCoordinator.status();
      if (state === 'pending' || state === 'storage-error' || state === 'signed-out') {
        setProfileSessionId(null);
        hide();
        setStatus(state === 'signed-out' ? 'unauthorized' : 'locked');
      }
    };
    const channel = 'BroadcastChannel' in window ? new BroadcastChannel(sessionChannel) : null;
    if (channel) channel.onmessage = invalidate;
    const pageHide = () => {
      hide();
      setStatus('loading');
    };
    window.addEventListener(sessionInvalidatedEvent, invalidate);
    window.addEventListener(signOutStateEvent, lockChanged);
    window.addEventListener('focus', visible);
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('pagehide', pageHide);
    window.addEventListener('pageshow', visible);
    return () => {
      generation.current++;
      request.current?.abort();
      channel?.close();
      window.removeEventListener(sessionInvalidatedEvent, invalidate);
      window.removeEventListener(signOutStateEvent, lockChanged);
      window.removeEventListener('focus', visible);
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('pagehide', pageHide);
      window.removeEventListener('pageshow', visible);
    };
  }, []);
  const profile = profileState?.sessionId === profileSessionId ? profileState?.profile : undefined;

  function readObservedProfile(sessionId: string) {
    const current = observedProfile.current;
    return current?.sessionId === sessionId ? current.profile : undefined;
  }

  function reportProfile(sessionId: string, next: PlayerProfile) {
    const previous = readObservedProfile(sessionId);
    if (previous && previous.version > next.version) return;

    const snapshot = { sessionId, profile: next };
    // Recovery can finish after a sibling reports a profile but before React renders it.
    observedProfile.current = snapshot;
    setProfileState(snapshot);
  }

  function reportFieldSave(sessionId: string, next: PlayerProfile, from: number) {
    reportProfile(sessionId, next);
    setRelatedVersion({ sessionId, from, to: next.version });
  }

  return (
    <main
      className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center gap-6 px-6 py-12"
      aria-busy={status === 'loading'}
    >
      <h1 className="text-3xl font-semibold">{messages.accountTitle}</h1>
      <SignOutNotice />
      {account ? (
        <>
          <p>
            {messages.emailPrefix} <bdi>{account.user.email}</bdi>
          </p>
          <p>{messages.accountVerified}</p>
          <p className="leading-8 text-muted-foreground">{messages.accountFeaturesUnavailable}</p>
          <Button asChild variant="outline">
            <Link href="/settings/password">{messages.changePassword}</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/settings/sessions">{messages.sessionSettings}</Link>
          </Button>
          <Button variant="outline" onClick={() => void logout()}>
            {messages.signOut}
          </Button>
        </>
      ) : status !== 'locked' ? (
        <Alert role="status">
          <AlertDescription>
            {status === 'loading'
              ? messages.accountLoading
              : status === 'reauthenticate'
                ? messages.sessionExpired
                : status === 'unauthorized'
                  ? messages.sessionRequired
                  : messages.sessionUnavailable}
          </AlertDescription>
        </Alert>
      ) : null}
      {profileSessionId ? (
        <div className="flex flex-col gap-6" key={profileSessionId}>
          <PlayerIdentityEditor
            sessionId={profileSessionId}
            visible={account !== null}
            avatarUrl={avatar?.sessionId === profileSessionId ? avatar.url : null}
            relatedVersion={relatedVersion?.sessionId === profileSessionId ? relatedVersion : null}
            onProfileChange={(next) => reportProfile(profileSessionId, next)}
            onSessionChanged={editorSessionChanged}
          />
          <ProfilePhotoEditor
            sessionId={profileSessionId}
            visible={account !== null}
            nameVersion={profile ? (profile.displayName ? profile.version : 0) : null}
            onAvatar={reportAvatar}
            onSavedVersion={(from, to) => {
              const previous = readObservedProfile(profileSessionId);
              if (previous?.version === from)
                reportProfile(profileSessionId, { ...previous, version: to });
              setRelatedVersion({ sessionId: profileSessionId, from, to });
            }}
            onSessionChanged={editorSessionChanged}
          />
          {profile ? (
            <div hidden={!account} className="space-y-6">
              <ProfileLocationEditor
                sessionId={profileSessionId}
                profile={profile}
                editing={locationEditorSession === profileSessionId}
                onEditingChange={(open) => setLocationEditorSession(open ? profileSessionId : null)}
                readLatestProfile={() => readObservedProfile(profileSessionId) ?? profile}
                onSessionChanged={editorSessionChanged}
                onProfileObserved={(next) => reportProfile(profileSessionId, next)}
                onSaved={(next, from) => reportFieldSave(profileSessionId, next, from)}
              />
              <ProfilePlayingLevelEditor
                sessionId={profileSessionId}
                profile={profile}
                visible={account !== null}
                readLatestProfile={() => readObservedProfile(profileSessionId) ?? profile}
                onSessionChanged={editorSessionChanged}
                onProfileObserved={(next) => reportProfile(profileSessionId, next)}
                onSaved={(next, from) => reportFieldSave(profileSessionId, next, from)}
              />
              <ProfilePlayingGoalsEditor
                sessionId={profileSessionId}
                profile={profile}
                onSessionChanged={editorSessionChanged}
                onProfileObserved={(next) => reportProfile(profileSessionId, next)}
                onSaved={(next, from) => reportFieldSave(profileSessionId, next, from)}
              />
              <ProfileWeeklyAvailabilityEditor
                sessionId={profileSessionId}
                profile={profile}
                onSessionChanged={editorSessionChanged}
                onProfileObserved={(next) => reportProfile(profileSessionId, next)}
                onSaved={(next, from) => reportFieldSave(profileSessionId, next, from)}
              />
              <ProfilePreferredVenuesEditor
                sessionId={profileSessionId}
                profile={profile}
                readLatestProfile={() => readObservedProfile(profileSessionId) ?? profile}
                onSessionChanged={editorSessionChanged}
                onProfileObserved={(next) => reportProfile(profileSessionId, next)}
                onSaved={(next, from) => reportFieldSave(profileSessionId, next, from)}
                onRepairLocation={() => {
                  setLocationEditorSession(profileSessionId);
                  requestAnimationFrame(() =>
                    document.getElementById('profile-location-form')?.focus(),
                  );
                }}
              />
              <ProfileAboutMeEditor
                sessionId={profileSessionId}
                profile={profile}
                visible={account !== null}
                readLatestProfile={() => readObservedProfile(profileSessionId) ?? profile}
                onSessionChanged={editorSessionChanged}
                onProfileObserved={(next) => reportProfile(profileSessionId, next)}
                onSaved={(next, from) => reportFieldSave(profileSessionId, next, from)}
              />
            </div>
          ) : null}
        </div>
      ) : null}
      <Button
        onClick={() => void load(true)}
        disabled={status === 'loading' || status === 'locked'}
      >
        {messages.refreshAccount}
      </Button>
      {status === 'unauthorized' || status === 'reauthenticate' ? (
        <Button asChild variant="outline">
          <Link href={status === 'reauthenticate' ? sessionRecoverySignin : '/signin'}>
            {messages.signin}
          </Link>
        </Button>
      ) : null}
    </main>
  );
}
