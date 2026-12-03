import assert from 'node:assert/strict';
import test from 'node:test';
import { profileCompleteness } from '../dist/profile/profile-completeness.js';

const nameOnly = {
  displayName: 'علی',
  location: null,
  hasPlayingLevel: false,
  hasPlayingGoals: false,
  hasWeeklyAvailability: false,
};

test('profile completeness lists saved requirements and waits for a city before requiring a neighborhood', () => {
  assert.deepEqual(profileCompleteness(nameOnly), {
    complete: false,
    missingFields: ['city', 'playingLevel', 'playingGoals', 'weeklyAvailability'],
  });

  const cityProfile = {
    ...nameOnly,
    hasPlayingLevel: true,
    hasPlayingGoals: true,
    hasWeeklyAvailability: true,
  };
  assert.deepEqual(
    profileCompleteness({
      ...cityProfile,
      location: { needsNeighborhood: true, hasNeighborhood: false },
    }),
    { complete: false, missingFields: ['neighborhood'] },
  );
  for (const location of [
    { needsNeighborhood: false, hasNeighborhood: false },
    { needsNeighborhood: true, hasNeighborhood: true },
  ]) {
    assert.deepEqual(profileCompleteness({ ...cityProfile, location }), {
      complete: true,
      missingFields: [],
    });
  }
});
