import { playerProfileSchema, profileSessionHeader, type PlayerProfile } from '@tender/contracts';

import { SignOutBlocked, signOutCoordinator } from './sign-out-coordinator';

type NameUpdate = { displayName: string; version: number };
type ProfileResult =
  | { status: 'current' | 'profile-conflict'; profile: PlayerProfile }
  | { status: 'invalid-name' | 'session-changed' | 'rejected' | 'unavailable' };

export async function requestPlayerProfile(
  sessionId: string,
  signal: AbortSignal,
  update?: NameUpdate,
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
  update?: NameUpdate,
): Promise<ProfileResult> {
  const headers = new Headers({ [profileSessionHeader]: sessionId });
  if (update) headers.set('Content-Type', 'application/json');
  try {
    const response = await fetch('/api/v1/profile', {
      headers,
      cache: 'no-store',
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      ...(update ? { method: 'PATCH', body: JSON.stringify(update) } : {}),
    });
    if (response.status === 401) return { status: 'session-changed' };
    if (response.ok)
      return { status: 'current', profile: playerProfileSchema.parse(await response.json()) };
    if (response.status === 400 || response.status === 409) {
      const body: unknown = await response.json();
      if (body && typeof body === 'object') {
        if (response.status === 409 && 'status' in body) {
          if (body.status === 'session-changed') return { status: 'session-changed' };
          if (body.status === 'profile-conflict' && 'profile' in body)
            return { status: 'profile-conflict', profile: playerProfileSchema.parse(body.profile) };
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
