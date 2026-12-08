import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcilePlayingLevelSave } from '../src/lib/playing-level-recovery.ts';

const submission = { version: 3, playingLevel: 'advanced' };
const initial = {
  version: 3,
  playingLevel: 'beginner',
  displayName: null,
  complete: false,
  missingFields: ['displayName'],
};
const read = (profile) => ({ status: 'current', profile });

test('a matching level confirms persistence even at the submitted version', () => {
  const profile = { ...initial, playingLevel: 'advanced' };
  assert.deepEqual(reconcilePlayingLevelSave(submission, read(profile), profile), {
    status: 'saved',
    profile,
  });
});

test('a newer observation supersedes a matching recovery response', () => {
  const recovery = { ...initial, version: 4, playingLevel: 'advanced' };
  const newer = { ...initial, version: 5, playingLevel: 'intermediate' };
  assert.deepEqual(reconcilePlayingLevelSave(submission, read(recovery), newer), {
    status: 'profile-conflict',
    profile: newer,
  });
});

test('a changed display name advances the shared version and makes a different level a conflict', () => {
  const profile = { ...initial, version: 4, displayName: 'Sara' };
  assert.deepEqual(reconcilePlayingLevelSave(submission, read(profile), initial), {
    status: 'profile-conflict',
    profile,
  });
});

test('an unchanged mismatching profile and an unavailable read leave the save unconfirmed', () => {
  assert.deepEqual(reconcilePlayingLevelSave(submission, read(initial), initial), {
    status: 'failed',
    profile: initial,
  });
  assert.deepEqual(reconcilePlayingLevelSave(submission, { status: 'unavailable' }, initial), {
    status: 'failed',
  });
});

test('a session change takes precedence over a previously observed matching level', () => {
  assert.deepEqual(
    reconcilePlayingLevelSave(
      submission,
      { status: 'session-changed' },
      {
        ...initial,
        playingLevel: 'advanced',
      },
    ),
    { status: 'session-changed' },
  );
});
