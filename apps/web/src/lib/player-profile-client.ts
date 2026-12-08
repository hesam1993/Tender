import {
  locationChoicesSchema,
  playerProfileSchema,
  profileSessionHeader,
  type LocationChoice,
  type PlayerProfile,
  type ProfileLocationUpdate,
  type ProfilePlayingGoalsUpdate,
  type ProfilePlayingLevelUpdate,
  type ProfileWeeklyAvailabilityUpdate,
} from '@tender/contracts';

import { SignOutBlocked, signOutCoordinator } from './sign-out-coordinator';

export type ProfileUpdate =
  | { displayName: string; version: number }
  | ProfileLocationUpdate
  | ProfilePlayingLevelUpdate
  | ProfilePlayingGoalsUpdate
  | ProfileWeeklyAvailabilityUpdate;
export type ProfileResult =
  | { status: 'current' | 'profile-conflict'; profile: PlayerProfile }
  | {
      status:
        | 'invalid-name'
        | 'invalid-location'
        | 'location-confirmation-required'
        | 'session-changed'
        | 'rejected'
        | 'unavailable';
    };

export async function requestPlayerProfile(
  sessionId: string,
  signal: AbortSignal,
  update?: ProfileUpdate,
): Promise<ProfileResult> {
  try {
    return await signOutCoordinator.access(() => sendProfileRequest(sessionId, signal, update));
  } catch (error) {
    return { status: error instanceof SignOutBlocked ? 'session-changed' : 'unavailable' };
  }
}

async function sendProfileRequest(
  sessionId: string,
  signal: AbortSignal,
  update?: ProfileUpdate,
): Promise<ProfileResult> {
  const headers = new Headers({ [profileSessionHeader]: sessionId });
  if (update) headers.set('Content-Type', 'application/json');
  try {
    let path = '/api/v1/profile';
    if (update && 'cityId' in update) path += '/location';
    else if (update && 'playingLevel' in update) path += '/playing-level';
    else if (update && 'playingGoals' in update) path += '/playing-goals';
    else if (update && 'windows' in update) path += '/weekly-availability';
    const response = await fetch(path, {
      headers,
      cache: 'no-store',
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      ...(update ? { method: 'PATCH', body: JSON.stringify(update) } : {}),
    });
    if (response.status === 401) return { status: 'session-changed' };
    if (response.ok)
      return { status: 'current', profile: playerProfileSchema.parse(await response.json()) };
    if (response.status === 400 || response.status === 409) {
      const body: unknown = await response.json().catch(() => null);
      if (body && typeof body === 'object') {
        if (response.status === 409 && 'status' in body) {
          if (body.status === 'session-changed') return { status: 'session-changed' };
          if (body.status === 'profile-conflict' && 'profile' in body) {
            const profile = playerProfileSchema.safeParse(body.profile);
            if (profile.success) return { status: 'profile-conflict', profile: profile.data };
          }
        }
        if ('code' in body) {
          if (body.code === 'invalid-location') return { status: 'invalid-location' };
          if (body.code === 'location-confirmation-required')
            return { status: 'location-confirmation-required' };
        }
        if (response.status === 400 && 'field' in body && body.field === 'displayName')
          return { status: 'invalid-name' };
      }
    }
    if (response.status >= 400 && response.status < 500 && response.status !== 408)
      return { status: 'rejected' };
  } catch {
    // A transport or decoding error can occur after the server commits the write.
  }
  return { status: 'unavailable' };
}

type LocationOptions =
  | { status: 'ready'; options: LocationChoice[] }
  | { status: 'unavailable' | 'session-changed' | 'invalid-location' };

export async function requestLocationOptions(
  sessionId: string,
  signal: AbortSignal,
  cityId?: string,
): Promise<LocationOptions> {
  const path = '/api/v1/profile/location/options';
  try {
    return await signOutCoordinator.access(async () => {
      const response = await fetch(cityId ? path + '?' + new URLSearchParams({ cityId }) : path, {
        headers: { [profileSessionHeader]: sessionId },
        cache: 'no-store',
        signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      });
      if (response.status === 401 || response.status === 409) return { status: 'session-changed' };
      if (response.status === 400) return { status: 'invalid-location' };
      if (!response.ok) return { status: 'unavailable' };
      return {
        status: 'ready',
        options: locationChoicesSchema.parse(await response.json()).options,
      };
    });
  } catch (error) {
    return { status: error instanceof SignOutBlocked ? 'session-changed' : 'unavailable' };
  }
}
