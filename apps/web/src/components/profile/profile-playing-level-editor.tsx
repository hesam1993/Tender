import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { playingLevelSchema, type PlayerProfile, type PlayingLevel } from '@tender/contracts';
import { Button } from '@/components/ui/button';
import { Field, FieldLabel } from '@/components/ui/field';
import { NativeSelect } from '@/components/ui/native-select';
import { requestPlayerProfile } from '@/lib/player-profile-client';
import { messages } from '@/locales/fa-IR';

type Props = {
  sessionId: string;
  profile: PlayerProfile;
  onSaved: (profile: PlayerProfile, from: number) => void;
  onProfileObserved: (profile: PlayerProfile) => void;
  onSessionChanged: () => void;
};

export function ProfilePlayingLevelEditor({
  sessionId,
  profile,
  onSaved,
  onProfileObserved,
  onSessionChanged,
}: Props) {
  const [draft, setDraft] = useState<{ version: number; level: PlayingLevel | '' } | null>(null);
  const [feedback, setFeedback] = useState<'saved' | 'conflict' | 'failed' | null>(null);
  const [saving, setSaving] = useState(false);
  const request = useRef<AbortController | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const select = useRef<HTMLSelectElement>(null);
  const restoreFocus = useRef(false);
  const editing = draft !== null;

  useEffect(() => () => request.current?.abort(), []);
  useLayoutEffect(() => {
    if (editing) select.current?.focus();
    else if (restoreFocus.current) {
      restoreFocus.current = false;
      editButton.current?.focus();
    }
  }, [editing]);
  useLayoutEffect(() => {
    if (!saving && (feedback === 'conflict' || feedback === 'failed')) saveButton.current?.focus();
  }, [feedback, saving]);

  function close() {
    restoreFocus.current = true;
    setDraft(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft?.level || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setSaving(true);
    setFeedback(null);
    const result = await requestPlayerProfile(sessionId, controller.signal, {
      version: draft.version,
      playingLevel: draft.level,
    });
    if (controller.signal.aborted) return;
    request.current = null;
    setSaving(false);
    if (result.status === 'session-changed') {
      onSessionChanged();
    } else if (result.status === 'current') {
      onSaved(result.profile, draft.version);
      setFeedback('saved');
      close();
    } else if (result.status === 'profile-conflict') {
      onProfileObserved(result.profile);
      setDraft({ ...draft, version: result.profile.version });
      setFeedback('conflict');
    } else {
      setFeedback('failed');
    }
  }

  return (
    <section aria-labelledby="profile-playing-level-title" className="flex flex-col gap-3">
      <h2 id="profile-playing-level-title" className="text-xl font-semibold">
        {messages.profilePlayingLevel}
      </h2>
      {profile.playingLevel ? (
        <p>{messages.profilePlayingLevelOptions[profile.playingLevel]}</p>
      ) : null}
      {draft ? (
        <form className="flex flex-col gap-3" aria-busy={saving} onSubmit={submit}>
          <Field>
            <FieldLabel htmlFor="profile-playing-level">{messages.profilePlayingLevel}</FieldLabel>
            <NativeSelect
              id="profile-playing-level"
              ref={select}
              value={draft.level}
              disabled={saving}
              onChange={(event) => {
                const level = playingLevelSchema.safeParse(event.target.value);
                if (level.success) setDraft({ ...draft, level: level.data });
              }}
            >
              <option value="" disabled>
                {messages.profilePlayingLevelChoose}
              </option>
              {playingLevelSchema.options.map((level) => (
                <option key={level} value={level}>
                  {messages.profilePlayingLevelOptions[level]}
                </option>
              ))}
            </NativeSelect>
          </Field>
          {feedback === 'conflict' ? (
            <div role="alert">
              <p>{messages.profilePlayingLevelConflict}</p>
              {profile.playingLevel === undefined ? (
                <p>{messages.profilePlayingLevelUnset}</p>
              ) : null}
              <p>
                {messages.profileSavedName}{' '}
                <bdi>{profile.displayName ?? messages.profileNoName}</bdi>
              </p>
            </div>
          ) : null}
          {feedback === 'failed' ? (
            <p role="alert">{messages.profilePlayingLevelSaveFailed}</p>
          ) : null}
          <Button ref={saveButton} type="submit" disabled={!draft.level || saving}>
            {messages.profilePlayingLevelSave}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={() => {
              setFeedback(null);
              close();
            }}
          >
            {messages.cancel}
          </Button>
        </form>
      ) : (
        <Button
          ref={editButton}
          type="button"
          variant="outline"
          onClick={() => {
            setFeedback(null);
            setDraft({ version: profile.version, level: profile.playingLevel ?? '' });
          }}
        >
          {messages.profilePlayingLevelEdit}
        </Button>
      )}
      {feedback === 'saved' ? <p role="status">{messages.profilePlayingLevelSaved}</p> : null}
    </section>
  );
}
