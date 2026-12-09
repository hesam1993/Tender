'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import {
  aboutMeLength,
  aboutMeLimit,
  normalizeAboutMe,
  type PlayerProfile,
} from '@tender/contracts';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import { requestPlayerProfile } from '@/lib/player-profile-client';
import { latestObservedProfile } from '@/lib/profile-save-recovery';
import { messages } from '@/locales/fa-IR';
import { AboutMeText } from './about-me-text';

type Props = {
  sessionId: string;
  profile: PlayerProfile;
  visible: boolean;
  readLatestProfile: () => PlayerProfile;
  onSaved: (profile: PlayerProfile, from: number) => void;
  onProfileObserved: (profile: PlayerProfile) => void;
  onSessionChanged: () => void;
};

function SavedAboutMe({ text }: { text?: string | undefined }) {
  return text ? <AboutMeText text={text} /> : <p>{messages.profileAboutMeEmpty}</p>;
}

export function ProfileAboutMeEditor({
  sessionId,
  profile,
  visible,
  readLatestProfile,
  onSaved,
  onProfileObserved,
  onSessionChanged,
}: Props) {
  const id = useId();
  const [draft, setDraft] = useState<{ text: string; version: number } | null>(null);
  const [feedback, setFeedback] = useState<'saved' | 'conflict' | 'failed' | 'invalid' | null>(
    null,
  );
  const [saving, setSaving] = useState(false);
  const operation = useRef<AbortController | null>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const save = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<'textarea' | 'edit' | 'save' | null>(null);
  const editing = draft !== null;
  const text = normalizeAboutMe(draft?.text ?? '');
  const count = aboutMeLength(text);
  const excess = count - aboutMeLimit;
  const invalid = excess > 0 || feedback === 'invalid';

  useEffect(() => () => operation.current?.abort(), []);
  useLayoutEffect(() => {
    if (!visible || saving || !pendingFocus.current) return;
    const target = { textarea, edit, save }[pendingFocus.current].current;
    if (target) {
      pendingFocus.current = null;
      target.focus();
    }
  }, [editing, feedback, saving, visible]);

  function close(nextFeedback: 'saved' | null) {
    pendingFocus.current = 'edit';
    setDraft(null);
    setFeedback(nextFeedback);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || invalid || operation.current) return;

    // The conflict summary and retry both use the same rendered profile.
    const version = feedback === 'conflict' ? profile.version : draft.version;
    if (version !== draft.version) setDraft({ ...draft, version });
    const controller = new AbortController();
    const { signal } = controller;
    operation.current = controller;
    setSaving(true);
    try {
      const result = await requestPlayerProfile(sessionId, signal, { version, aboutMe: text });
      if (signal.aborted) return;
      const outcome =
        result.status === 'unavailable' ? await requestPlayerProfile(sessionId, signal) : result;
      if (signal.aborted) return;

      if (outcome.status === 'session-changed') {
        onSessionChanged();
      } else if (result.status === 'current') {
        onSaved(result.profile, version);
        close('saved');
      } else if (outcome.status === 'current' || outcome.status === 'profile-conflict') {
        const latest = latestObservedProfile(outcome.profile, readLatestProfile());
        // A recovery read can include other writes. Only a PATCH response proves this editor's version change.
        onProfileObserved(latest);
        if (
          outcome.status === 'current' &&
          latest.version > version &&
          (latest.aboutMe ?? '') === text
        ) {
          close('saved');
        } else {
          pendingFocus.current = 'save';
          if (outcome.status === 'profile-conflict' || latest.version !== version) {
            setDraft({ ...draft, version: latest.version });
            setFeedback('conflict');
          } else {
            setFeedback('failed');
          }
        }
      } else {
        pendingFocus.current = outcome.status === 'invalid-about-me' ? 'textarea' : 'save';
        setFeedback(outcome.status === 'invalid-about-me' ? 'invalid' : 'failed');
      }
    } finally {
      operation.current = null;
      if (!signal.aborted) setSaving(false);
    }
  }

  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="text-xl font-semibold">
        {messages.profileAboutMe}
      </h2>
      {draft ? (
        <form className="flex flex-col gap-3" aria-busy={saving} onSubmit={submit}>
          {feedback === 'conflict' ? (
            <>
              <Alert>
                <AlertDescription>{messages.profileAboutMeConflict}</AlertDescription>
              </Alert>
              <div className="flex flex-col gap-1">
                <h3 className="font-medium">{messages.profileAboutMeCurrent}</h3>
                <SavedAboutMe text={profile.aboutMe} />
              </div>
            </>
          ) : null}
          <FieldGroup>
            <Field data-invalid={invalid} data-disabled={saving}>
              <FieldLabel htmlFor={`${id}-draft`}>{messages.profileAboutMe}</FieldLabel>
              <FieldDescription id={`${id}-privacy`}>
                {messages.profileAboutMePrivacy}
              </FieldDescription>
              <Textarea
                ref={textarea}
                id={`${id}-draft`}
                dir="auto"
                rows={4}
                className="max-h-64 min-h-28 aria-invalid:border-destructive aria-invalid:bg-destructive-surface [unicode-bidi:plaintext]"
                aria-describedby={
                  invalid ? `${id}-privacy ${id}-count ${id}-error` : `${id}-privacy ${id}-count`
                }
                aria-invalid={invalid || undefined}
                disabled={saving}
                value={draft.text}
                onChange={(event) => {
                  setDraft({ ...draft, text: event.target.value });
                  if (feedback === 'failed' || feedback === 'invalid') setFeedback(null);
                }}
              />
              <FieldDescription id={`${id}-count`}>
                {messages.profileAboutMeCount(count, aboutMeLimit)}
              </FieldDescription>
              {invalid ? (
                <FieldError id={`${id}-error`}>
                  {excess > 0
                    ? messages.profileAboutMeOverLimit(excess)
                    : messages.profileAboutMeInvalid}
                </FieldError>
              ) : null}
            </Field>
          </FieldGroup>
          {feedback === 'failed' ? (
            <FieldError>{messages.profileAboutMeUnconfirmed}</FieldError>
          ) : null}
          <Button ref={save} type="submit" disabled={saving || invalid}>
            {feedback === 'conflict'
              ? messages.profileAboutMeSaveDraft
              : messages.profileAboutMeSave}
          </Button>
          <Button type="button" variant="outline" disabled={saving} onClick={() => close(null)}>
            {feedback === 'conflict' ? messages.profileAboutMeUseSaved : messages.cancel}
          </Button>
        </form>
      ) : (
        <>
          <SavedAboutMe text={profile.aboutMe} />
          <Button
            ref={edit}
            type="button"
            variant="outline"
            onClick={() => {
              pendingFocus.current = 'textarea';
              setFeedback(null);
              setDraft({ text: profile.aboutMe ?? '', version: profile.version });
            }}
          >
            {messages.profileAboutMeEdit}
          </Button>
        </>
      )}
      {feedback === 'saved' ? <p role="status">{messages.profileAboutMeSaved}</p> : null}
    </section>
  );
}
