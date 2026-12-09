import type { PlayerProfile } from '@tender/contracts';

export function latestObservedProfile(
  response: PlayerProfile | undefined,
  observed: PlayerProfile,
) {
  return response && response.version >= observed.version ? response : observed;
}
