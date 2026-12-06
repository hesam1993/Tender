'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { playingGoalIds, type PlayerProfile, type PlayingGoal } from '@tender/contracts';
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
import { requestPlayerProfile } from '@/lib/player-profile-client';
import { formatProfilePlayingGoals, messages } from '@/locales/fa-IR';

type Props = {
  sessionId: string;
  profile: PlayerProfile;
  onSaved: (profile: PlayerProfile, from: number) => void;
  onProfileObserved: (profile: PlayerProfile) => void;
  onSessionChanged: () => void;
};

export function ProfilePlayingGoalsEditor({
  sessionId,
  profile,
  onSaved,
  onProfileObserved,
  onSessionChanged,
}: Props) {
  const id = useId();
  const [draft, setDraft] = useState<{ version: number; goals: PlayingGoal[] } | null>(null);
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
    if (draft.goals.length === 0) {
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
    const result = await requestPlayerProfile(sessionId, controller.signal, {
      version,
      playingGoals: draft.goals,
    });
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
      const savedGoals = current.playingGoals;
      onProfileObserved(current);
      if (
        outcome.status === 'current' &&
        savedGoals?.length === draft.goals.length &&
        draft.goals.every((goal) => savedGoals.includes(goal))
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
        {messages.profilePlayingGoals}
      </h2>
      <p>{formatProfilePlayingGoals(profile.playingGoals)}</p>
      {draft ? (
        <form className="flex flex-col gap-3" aria-busy={saving} onSubmit={submit}>
          <FieldSet className="gap-2" disabled={saving}>
            <FieldLegend className="sr-only">{messages.profilePlayingGoals}</FieldLegend>
            <FieldGroup className="gap-1" data-slot="checkbox-group">
              {playingGoalIds.map((goal, index) => {
                const optionId = `${id}-${goal}`;
                return (
                  <Field
                    key={goal}
                    orientation="horizontal"
                    data-invalid={invalid}
                    className="rounded-md data-[invalid=true]:bg-destructive-surface data-[invalid=true]:outline data-[invalid=true]:outline-destructive"
                  >
                    <FieldLabel htmlFor={optionId} className="min-h-11 cursor-pointer px-2">
                      <input
                        ref={index === 0 ? firstOption : undefined}
                        id={optionId}
                        type="checkbox"
                        className="size-5 shrink-0 accent-court focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                        aria-invalid={invalid || undefined}
                        aria-describedby={invalid ? `${id}-error` : undefined}
                        checked={draft.goals.includes(goal)}
                        onChange={(event) => {
                          const goals = event.target.checked
                            ? [...draft.goals, goal]
                            : draft.goals.filter((selected) => selected !== goal);
                          setDraft({ ...draft, goals });
                          setInvalid(false);
                          if (feedback === 'failed') setFeedback(null);
                        }}
                      />
                      {messages.profilePlayingGoalsOptions[goal]}
                    </FieldLabel>
                  </Field>
                );
              })}
            </FieldGroup>
            {invalid ? (
              <FieldError id={`${id}-error`}>{messages.profilePlayingGoalsRequired}</FieldError>
            ) : null}
          </FieldSet>
          {feedback === 'conflict' ? (
            <Alert>
              <AlertDescription>{messages.profilePlayingGoalsConflict}</AlertDescription>
            </Alert>
          ) : null}
          {feedback === 'failed' ? (
            <FieldError>{messages.profilePlayingGoalsUnconfirmed}</FieldError>
          ) : null}
          <Button ref={saveButton} type="submit" disabled={saving}>
            {feedback === 'conflict'
              ? messages.profilePlayingGoalsSaveDraft
              : messages.profilePlayingGoalsSave}
          </Button>
          <Button type="button" variant="outline" disabled={saving} onClick={() => close(null)}>
            {feedback === 'conflict' ? messages.profilePlayingGoalsUseSaved : messages.cancel}
          </Button>
        </form>
      ) : (
        <Button
          ref={editButton}
          type="button"
          variant="outline"
          onClick={() => {
            setFeedback(null);
            setDraft({ version: profile.version, goals: profile.playingGoals ?? [] });
          }}
        >
          {messages.profilePlayingGoalsEdit}
        </Button>
      )}
      {feedback === 'saved' ? <p role="status">{messages.profilePlayingGoalsSaved}</p> : null}
    </section>
  );
}
