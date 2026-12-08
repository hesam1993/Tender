import type { PlayerProfile, ProfilePlayingLevelUpdate } from '@tender/contracts';
import type { ProfileResult } from './player-profile-client';

type RecoveryOutcome =
  | { status: 'saved' | 'profile-conflict' | 'failed'; profile: PlayerProfile }
  | { status: 'failed' }
  | { status: 'session-changed' };

export function reconcilePlayingLevelSave(
  submission: ProfilePlayingLevelUpdate,
  recovery: ProfileResult,
  latestProfile: PlayerProfile,
): RecoveryOutcome {
  if (recovery.status === 'session-changed') return { status: 'session-changed' };
  if (recovery.status !== 'current') return { status: 'failed' };

  const profile =
    latestProfile.version > recovery.profile.version ? latestProfile : recovery.profile;
  if (profile.playingLevel === submission.playingLevel) return { status: 'saved', profile };
  return { status: profile.version > submission.version ? 'profile-conflict' : 'failed', profile };
}
