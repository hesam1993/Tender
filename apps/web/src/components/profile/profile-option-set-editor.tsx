'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import type { PlayerProfile } from '@tender/contracts';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field';
import { requestPlayerProfile, type ProfileUpdate } from '@/lib/player-profile-client';
import { messages } from '@/locales/fa-IR';

export type ProfileOptionSetEditorProps = {
  sessionId: string;
  profile: PlayerProfile;
  onSaved: (profile: PlayerProfile, from: number) => void;
  onProfileObserved: (profile: PlayerProfile) => void;
  onSessionChanged: () => void;
};

type OptionSet<Option extends string> = {
  options: readonly Option[];
  label: (option: Option) => string;
  read: (profile: PlayerProfile) => readonly Option[] | undefined;
  summary: (options: readonly Option[] | undefined) => string;
  update: (version: number, options: Option[]) => ProfileUpdate;
  copy: {
    title: string;
    context?: string;
    edit: string;
    save: string;
    saved: string;
    required: string;
    conflict: string;
    saveDraft: string;
    useSaved: string;
    unconfirmed: string;
  };
};

export function ProfileOptionSetEditor<Option extends string>({
  optionSet,
  sessionId,
  profile,
  onSaved,
  onProfileObserved,
  onSessionChanged,
}: ProfileOptionSetEditorProps & { optionSet: OptionSet<Option> }) {
  const { copy } = optionSet;
  const id = useId();
  const [draft, setDraft] = useState<{ version: number; options: Option[] } | null>(null);
  const [feedback, setFeedback] = useState<'saved' | 'conflict' | 'failed' | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [saving, setSaving] = useState(false);
  const request = useRef<AbortController | null>(null);
  const latestProfile = useRef(profile);
  const firstOption = useRef<HTMLInputElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const editing = draft !== null;

  useEffect(() => () => request.current?.abort(), []);
  useLayoutEffect(() => {
    latestProfile.current = profile;
  }, [profile]);
  useLayoutEffect(() => {
    if (editing) firstOption.current?.focus();
    else if (restoreFocus.current) {
      restoreFocus.current = false;
      editButton.current?.focus();
    }
  }, [editing]);
  useLayoutEffect(() => {
    if (!saving && (feedback === 'conflict' || feedback === 'failed')) saveButton.current?.focus();
  }, [feedback, saving]);

  function close(nextFeedback: 'saved' | null) {
    restoreFocus.current = true;
    setFeedback(nextFeedback);
    setInvalid(false);
    setDraft(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || request.current) return;
    if (draft.options.length === 0) {
      setInvalid(true);
      firstOption.current?.focus();
      return;
    }

    const version =
      feedback === 'conflict' ? Math.max(draft.version, profile.version) : draft.version;
    if (version !== draft.version) setDraft({ ...draft, version });
    const controller = new AbortController();
    request.current = controller;
    setSaving(true);
    setFeedback(null);
    const result = await requestPlayerProfile(
      sessionId,
      controller.signal,
      optionSet.update(version, draft.options),
    );
    let outcome = result;
    if (result.status === 'unavailable' && !controller.signal.aborted) {
      outcome = await requestPlayerProfile(sessionId, controller.signal);
    }
    if (controller.signal.aborted) return;
    request.current = null;
    setSaving(false);

    if (outcome.status === 'session-changed') {
      onSessionChanged();
    } else if (result.status === 'current') {
      onSaved(result.profile, version);
      close('saved');
    } else if (outcome.status === 'current' || outcome.status === 'profile-conflict') {
      // Another editor can observe a newer profile while the request is in flight.
      const current =
        latestProfile.current.version > outcome.profile.version
          ? latestProfile.current
          : outcome.profile;
      const savedOptions = optionSet.read(current);
      onProfileObserved(current);
      if (
        outcome.status === 'current' &&
        savedOptions?.length === draft.options.length &&
        draft.options.every((option) => savedOptions.includes(option))
      ) {
        close('saved');
      } else if (outcome.status === 'profile-conflict' || current.version !== version) {
        setDraft({ ...draft, version: current.version });
        setFeedback('conflict');
      } else {
        setFeedback('failed');
      }
    } else {
      setFeedback('failed');
    }
  }

  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="text-xl font-semibold">
        {copy.title}
      </h2>
      <p>{optionSet.summary(optionSet.read(profile))}</p>
      {copy.context ? <p>{copy.context}</p> : null}
      {draft ? (
        <form className="flex flex-col gap-3" aria-busy={saving} onSubmit={submit}>
          <FieldSet className="gap-2" disabled={saving}>
            <FieldLegend className="sr-only">{copy.title}</FieldLegend>
            <FieldGroup className="gap-1" data-slot="checkbox-group">
              {optionSet.options.map((option, index) => {
                const optionId = `${id}-${option}`;
                return (
                  <Field
                    key={option}
                    orientation="horizontal"
                    data-invalid={invalid}
                    className="rounded-md data-[invalid=true]:bg-destructive-surface data-[invalid=true]:outline data-[invalid=true]:outline-destructive"
                  >
                    <FieldLabel htmlFor={optionId} className="min-h-11 cursor-pointer px-2">
                      <input
                        ref={index === 0 ? firstOption : undefined}
                        id={optionId}
                        type="checkbox"
                        className="size-5 shrink-0 accent-selection focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                        aria-invalid={invalid || undefined}
                        aria-describedby={invalid ? `${id}-error` : undefined}
                        checked={draft.options.includes(option)}
                        onChange={(event) => {
                          const options = event.target.checked
                            ? [...draft.options, option]
                            : draft.options.filter((selected) => selected !== option);
                          setDraft({ ...draft, options });
                          setInvalid(false);
                          if (feedback === 'failed') setFeedback(null);
                        }}
                      />
                      {optionSet.label(option)}
                    </FieldLabel>
                  </Field>
                );
              })}
            </FieldGroup>
            {invalid ? <FieldError id={`${id}-error`}>{copy.required}</FieldError> : null}
          </FieldSet>
          {feedback === 'conflict' ? (
            <Alert>
              <AlertDescription>{copy.conflict}</AlertDescription>
            </Alert>
          ) : null}
          {feedback === 'failed' ? <FieldError>{copy.unconfirmed}</FieldError> : null}
          <Button ref={saveButton} type="submit" disabled={saving}>
            {feedback === 'conflict' ? copy.saveDraft : copy.save}
          </Button>
          <Button type="button" variant="outline" disabled={saving} onClick={() => close(null)}>
            {feedback === 'conflict' ? copy.useSaved : messages.cancel}
          </Button>
        </form>
      ) : (
        <Button
          ref={editButton}
          type="button"
          variant="outline"
          onClick={() => {
            setFeedback(null);
            setDraft({ version: profile.version, options: [...(optionSet.read(profile) ?? [])] });
          }}
        >
          {copy.edit}
        </Button>
      )}
      {feedback === 'saved' ? <p role="status">{copy.saved}</p> : null}
    </section>
  );
}
