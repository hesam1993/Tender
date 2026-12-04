import { useEffect, useRef, useState, type FormEvent } from 'react';
import { UserRound } from 'lucide-react';
import { displayNameSchema, type PlayerProfile } from '@tender/contracts';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { requestPlayerProfile } from '@/lib/player-profile-client';
import { messages } from '@/locales/fa-IR';

type EditorStatus =
  | 'loading'
  | 'load-failed'
  | 'ready'
  | 'saving'
  | 'saved'
  | 'conflict'
  | 'unconfirmed'
  | 'rejected';

export function PlayerIdentityEditor({
  sessionId,
  visible,
  onSessionChanged,
  onProfileChange,
  avatarUrl,
  relatedVersion,
}: {
  sessionId: string;
  visible: boolean;
  onSessionChanged: () => void;
  onProfileChange: (profile: PlayerProfile) => void;
  avatarUrl: string | null;
  relatedVersion: { from: number; to: number } | null;
}) {
  const [profile, setProfile] = useState<PlayerProfile | null>(null);
  const [draft, setDraft] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [status, setStatus] = useState<EditorStatus>('loading');
  const lifetime = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (relatedVersion)
      setProfile((current) =>
        current?.version === relatedVersion.from
          ? { ...current, version: relatedVersion.to }
          : current,
      );
  }, [relatedVersion]);

  function accept(current: PlayerProfile, nextStatus: 'ready' | 'saved') {
    setProfile(current);
    onProfileChange(current);
    setDraft(current.displayName ?? '');
    setInvalid(false);
    setStatus(nextStatus);
  }

  async function load(signal: AbortSignal) {
    setStatus('loading');
    const result = await requestPlayerProfile(sessionId, signal);
    if (signal.aborted) return;
    if (result.status === 'session-changed') onSessionChanged();
    else if (result.status === 'current') accept(result.profile, 'ready');
    else setStatus('load-failed');
  }

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    void load(controller.signal);
    return () => controller.abort();
  }, [sessionId]);

  function showConflict(current: PlayerProfile) {
    setProfile(current);
    setStatus('conflict');
  }

  async function save() {
    const signal = lifetime.current?.signal;
    if (!profile || !signal || status === 'saving') return;
    const parsed = displayNameSchema.safeParse(draft);
    if (!parsed.success) {
      setInvalid(true);
      input.current?.focus();
      return;
    }

    input.current?.focus();
    setStatus('saving');
    const result = await requestPlayerProfile(sessionId, signal, {
      version: profile.version,
      displayName: parsed.data,
    });
    if (signal.aborted) return;
    if (result.status === 'current') {
      accept(result.profile, 'saved');
    } else if (result.status === 'profile-conflict') {
      showConflict(result.profile);
    } else if (result.status === 'session-changed') {
      onSessionChanged();
    } else if (result.status === 'invalid-name') {
      setStatus(status);
      setInvalid(true);
      input.current?.focus();
    } else if (result.status === 'rejected') {
      setStatus('rejected');
    } else {
      const recovered = await requestPlayerProfile(sessionId, signal);
      if (signal.aborted) return;
      if (recovered.status === 'session-changed') onSessionChanged();
      else if (
        recovered.status === 'current' &&
        recovered.profile.version > profile.version &&
        recovered.profile.displayName === parsed.data
      )
        accept(recovered.profile, 'saved');
      else if (recovered.status === 'current' && recovered.profile.version !== profile.version)
        showConflict(recovered.profile);
      else setStatus('unconfirmed');
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status !== 'conflict') void save();
  }

  if (!visible) return null;

  const saving = status === 'saving';
  return (
    <section aria-labelledby="player-identity-title" className="flex flex-col gap-4">
      <h2 id="player-identity-title" className="text-xl font-semibold">
        {messages.playerIdentity}
      </h2>
      <div className="flex items-center gap-3">
        {avatarUrl ? (
          <img
            src={avatarUrl}
            alt={messages.profilePhotoAvatar}
            className="size-12 shrink-0 rounded-full object-cover"
          />
        ) : (
          <span
            role="img"
            aria-label={messages.profileAvatarPlaceholder}
            className="flex size-12 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"
          >
            <UserRound aria-hidden="true" className="size-6" />
          </span>
        )}
        {profile?.displayName && status !== 'conflict' ? (
          <bdi className="min-w-0 wrap-anywhere font-medium">{profile.displayName}</bdi>
        ) : null}
      </div>
      {!profile ? (
        <Alert role="status">
          <AlertDescription>
            {status === 'load-failed' ? messages.profileLoadFailed : messages.profileLoading}
            {status === 'load-failed' ? (
              <Button
                variant="outline"
                onClick={() => {
                  if (lifetime.current) void load(lifetime.current.signal);
                }}
              >
                {messages.profileRetryLoad}
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : (
        <form onSubmit={submit} noValidate aria-busy={saving}>
          <FieldGroup className="gap-4">
            <Field data-invalid={invalid}>
              <FieldLabel htmlFor="player-display-name">{messages.displayName}</FieldLabel>
              <Input
                ref={input}
                id="player-display-name"
                dir="auto"
                autoComplete="nickname"
                aria-invalid={invalid}
                aria-describedby={invalid ? 'display-name-error' : undefined}
                readOnly={saving}
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value);
                  setInvalid(false);
                  if (status !== 'conflict') setStatus('ready');
                }}
              />
              {invalid ? (
                <FieldError id="display-name-error">{messages.displayNameRequirements}</FieldError>
              ) : null}
            </Field>
            {status === 'conflict' ? (
              <div className="flex flex-col gap-3">
                <Alert>
                  <AlertDescription>
                    <p>{messages.profileConflict}</p>
                    <p>
                      {messages.profileSavedName}{' '}
                      <bdi className="wrap-anywhere">
                        {profile.displayName ?? messages.profileNoName}
                      </bdi>
                    </p>
                  </AlertDescription>
                </Alert>
                <Button type="button" onClick={() => void save()}>
                  {messages.profileSaveDraft}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    input.current?.focus();
                    accept(profile, 'ready');
                  }}
                >
                  {messages.profileUseSaved}
                </Button>
              </div>
            ) : (
              <Button type="submit" disabled={saving}>
                {saving ? messages.profileSaving : messages.profileSave}
              </Button>
            )}
          </FieldGroup>
          {status === 'saved' ? (
            <p className="mt-3" role="status">
              {messages.profileSaved}
            </p>
          ) : null}
          {status === 'rejected' ? (
            <p className="mt-3 text-destructive" role="alert">
              {messages.profileSaveRejected}
            </p>
          ) : null}
          {status === 'unconfirmed' ? (
            <p className="mt-3 text-destructive" role="alert">
              {messages.profileSaveUnconfirmed}
            </p>
          ) : null}
        </form>
      )}
    </section>
  );
}
