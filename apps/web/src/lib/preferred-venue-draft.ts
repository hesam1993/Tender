import { sameVenueIds, type PlayerProfile, type PreferredVenue } from '@tender/contracts';

export type PreferredVenueEdits = ReadonlyMap<string, PreferredVenue | null>;

export function latestObservedProfile(
  response: PlayerProfile | undefined,
  observed: PlayerProfile,
) {
  return response && response.version >= observed.version ? response : observed;
}

export function applyVenueEdits(saved: readonly PreferredVenue[], edits: PreferredVenueEdits) {
  const effective = new Map(saved.map((venue) => [venue.id, venue]));
  for (const [id, venue] of edits) {
    if (venue && !effective.has(id)) effective.set(id, venue);
    if (!venue) effective.delete(id);
  }
  return [...effective.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function preferredVenueSaveMatches(
  profile: PlayerProfile,
  expectedCity: string | null,
  expectedIds: string[],
) {
  return (
    (profile.location?.city.id ?? null) === expectedCity &&
    sameVenueIds(profile.preferredVenues?.map(({ id }) => id) ?? [], expectedIds)
  );
}
