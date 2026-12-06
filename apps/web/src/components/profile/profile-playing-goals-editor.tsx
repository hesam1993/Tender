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
import { messages } from '@/locales/fa-IR';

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
  const [feedback, setFeedback] = useState<'saved' | 'required' | 'conflict' | 'failed' | null>(
    null,
  );
  const [saving, setSaving] = useState(false);
  const request = useRef<AbortController | null>(null);
  const firstOption = useRef<HTMLInputElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const editing = draft !== null;
  const savedLabels = playingGoalIds
    .filter((goal) => profile.playingGoals?.includes(goal))
    .map((goal) => messages.profilePlayingGoalsOptions[goal]);

  useEffect(() => () => request.current?.abort(), []);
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
    setDraft(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || request.current) return;
    if (draft.goals.length === 0) {
      setFeedback('required');
      firstOption.current?.focus();
      return;
    }

    const controller = new AbortController();
    request.current = controller;
    setSaving(true);
    setFeedback(null);
    const result = await requestPlayerProfile(sessionId, controller.signal, {
      version: draft.version,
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
      onSaved(result.profile, draft.version);
      close('saved');
    } else if (outcome.status === 'profile-conflict') {
      onProfileObserved(outcome.profile);
      setDraft({ ...draft, version: outcome.profile.version });
      setFeedback('conflict');
    } else if (outcome.status === 'current') {
      const currentGoals = outcome.profile.playingGoals;
      onProfileObserved(outcome.profile);
      if (
        currentGoals?.length === draft.goals.length &&
        draft.goals.every((goal) => currentGoals.includes(goal))
      ) {
        close('saved');
      } else if (outcome.profile.version !== draft.version) {
        setDraft({ ...draft, version: outcome.profile.version });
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
      <p>{savedLabels.length ? savedLabels.join('، ') : messages.profilePlayingGoalsUnset}</p>
      {draft ? (
        <form className="flex flex-col gap-3" aria-busy={saving} onSubmit={submit}>
          <FieldSet className="gap-2" disabled={saving}>
            <FieldLegend className="sr-only">{messages.profilePlayingGoals}</FieldLegend>
            <FieldGroup className="gap-1" data-slot="checkbox-group">
              {playingGoalIds.map((goal, index) => {
                const optionId = `${id}-${goal}`;
                return (
                  <Field key={goal} orientation="horizontal" data-invalid={feedback === 'required'}>
                    <FieldLabel htmlFor={optionId} className="min-h-11 cursor-pointer">
                      <input
                        ref={index === 0 ? firstOption : undefined}
                        id={optionId}
                        type="checkbox"
                        className="size-5 shrink-0 accent-court focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                        aria-invalid={feedback === 'required' || undefined}
                        aria-describedby={feedback === 'required' ? `${id}-error` : undefined}
                        checked={draft.goals.includes(goal)}
                        onChange={(event) => {
                          const goals = event.target.checked
                            ? [...draft.goals, goal]
                            : draft.goals.filter((selected) => selected !== goal);
                          setDraft({ ...draft, goals });
                          if (feedback === 'required' || feedback === 'failed') setFeedback(null);
                        }}
                      />
                      {messages.profilePlayingGoalsOptions[goal]}
                    </FieldLabel>
                  </Field>
                );
              })}
            </FieldGroup>
            {feedback === 'required' ? (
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
