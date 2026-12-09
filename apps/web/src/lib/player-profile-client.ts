import {
  locationChoicesSchema,
  catalogVenuePageSchema,
  playerProfileSchema,
  preferredVenueIdsSchema,
  profileSessionHeader,
  type LocationChoice,
  type PlayerProfile,
  type ProfileAboutMeUpdate,
  type ProfileLocationUpdate,
  type ProfilePreferredVenuesUpdate,
  type ProfilePlayingGoalsUpdate,
  type ProfilePlayingLevelUpdate,
  type ProfileWeeklyAvailabilityUpdate,
} from '@tender/contracts';

import { SignOutBlocked, signOutCoordinator } from './sign-out-coordinator';

export type ProfileUpdate =
  | { displayName: string; version: number }
  | ProfileLocationUpdate
  | ProfilePreferredVenuesUpdate
  | ProfilePlayingLevelUpdate
  | ProfilePlayingGoalsUpdate
  | ProfileAboutMeUpdate
  | ProfileWeeklyAvailabilityUpdate;
export type ProfileResult =
  | { status: 'current'; profile: PlayerProfile }
  | { status: 'profile-conflict'; profile: PlayerProfile; invalidPreferredVenueIds?: string[] }
  | {
      status: 'invalid-preferred-venues' | 'venue-removal-confirmation-required';
      venueIds: string[];
    }
  | {
      status:
        | 'invalid-name'
        | 'invalid-about-me'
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
    else if (update && 'venueIds' in update) path += '/preferred-venues';
    else if (update && 'aboutMe' in update) path += '/about-me';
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
            const invalid =
              'invalidPreferredVenueIds' in body
                ? preferredVenueIdsSchema.safeParse(body.invalidPreferredVenueIds)
                : undefined;
            if (profile.success)
              return {
                status: 'profile-conflict',
                profile: profile.data,
                ...(invalid?.success ? { invalidPreferredVenueIds: invalid.data } : {}),
              };
          }
        }
        if ('code' in body) {
          if (
            'venueIds' in body &&
            ((response.status === 400 && body.code === 'invalid-preferred-venues') ||
              (response.status === 409 && body.code === 'venue-removal-confirmation-required'))
          ) {
            const ids = preferredVenueIdsSchema.safeParse(body.venueIds);
            if (ids.success) return { status: body.code, venueIds: ids.data };
          }
          if (body.code === 'invalid-location') return { status: 'invalid-location' };
          if (body.code === 'location-confirmation-required')
            return { status: 'location-confirmation-required' };
        }
        if (response.status === 400 && 'field' in body) {
          if (body.field === 'displayName') return { status: 'invalid-name' };
          if (body.field === 'aboutMe') return { status: 'invalid-about-me' };
        }
      }
    }
    if (response.status >= 400 && response.status < 500 && response.status !== 408)
      return { status: 'rejected' };
  } catch {
    // A transport or decoding error can occur after the server commits the write.
  }
  return { status: 'unavailable' };
}

export async function requestVenueOptions(
  cityId: string,
  signal: AbortSignal,
  query: { q: string; neighborhoodId: string; after?: string },
) {
  const search = new URLSearchParams();
  if (query.q) search.set('q', query.q);
  if (query.neighborhoodId) search.set('neighborhoodId', query.neighborhoodId);
  if (query.after) search.set('after', query.after);
  try {
    const response = await fetch(
      `/api/v1/catalog/cities/${encodeURIComponent(cityId)}/venues?${search}`,
      {
        cache: 'no-store',
        signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      },
    );
    if (response.status === 404) return { status: 'city-unavailable' } as const;
    if (response.status === 400) return { status: 'invalid-filter' } as const;
    if (response.ok) {
      const page = catalogVenuePageSchema.parse(await response.json());
      if (page.cityId === cityId) return { status: 'ready', page } as const;
    }
  } catch {
    // Keep the draft independent of transport and decoding failures.
  }
  return { status: 'unavailable' } as const;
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
