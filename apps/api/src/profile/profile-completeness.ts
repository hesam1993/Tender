import type { ProfileField } from '@tender/contracts';

type SavedProfileFields = {
  displayName: string | null;
  location: { needsNeighborhood: boolean; hasNeighborhood: boolean } | null;
  hasPlayingLevel: boolean;
  hasPlayingGoals: boolean;
  hasWeeklyAvailability: boolean;
};

export function profileCompleteness(fields: SavedProfileFields) {
  const missingFields: ProfileField[] = [];
  if (!fields.displayName) missingFields.push('displayName');
  if (!fields.location) missingFields.push('city');
  else if (fields.location.needsNeighborhood && !fields.location.hasNeighborhood)
    missingFields.push('neighborhood');
  if (!fields.hasPlayingLevel) missingFields.push('playingLevel');
  if (!fields.hasPlayingGoals) missingFields.push('playingGoals');
  if (!fields.hasWeeklyAvailability) missingFields.push('weeklyAvailability');
  return { complete: missingFields.length === 0, missingFields };
}
