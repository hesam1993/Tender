import assert from 'node:assert/strict';
import test from 'node:test';
import { applyVenueEdits, preferredVenueSaveMatches } from '../src/lib/preferred-venue-draft.ts';
import { latestObservedProfile } from '../src/lib/profile-save-recovery.ts';

const venue = (id, city = 'ir-tehran') => ({ id, city: { id: city }, status: 'active' });

test('reapplying explicit edits keeps another tab’s saved changes and the draft removal', () => {
  const added = venue('court-c');
  const sameAdditionSaved = { ...added, status: 'unavailable' };
  const draft = new Map([
    ['court-a', null],
    ['court-c', added],
  ]);
  assert.deepEqual(applyVenueEdits([venue('court-a'), venue('court-b')], draft), [
    venue('court-b'),
    added,
  ]);
  assert.deepEqual(applyVenueEdits([sameAdditionSaved], draft), [sameAdditionSaved]);
});

test('a late conflict response cannot supersede a newer Account observation', () => {
  const stale = { version: 3, preferredVenues: [venue('court-a')] };
  const latest = { version: 4, preferredVenues: [venue('court-b')] };
  assert.equal(latestObservedProfile(stale, latest), latest);
  assert.equal(latestObservedProfile(latest, stale), latest);
});

test('interrupted saves reconcile by saved city and unordered selection', () => {
  const saved = {
    location: { city: { id: 'ir-tehran' } },
    preferredVenues: [venue('court-b'), venue('court-a')],
  };
  assert.equal(preferredVenueSaveMatches(saved, 'ir-tehran', ['court-a', 'court-b']), true);
  assert.equal(preferredVenueSaveMatches(saved, 'ir-mashhad', ['court-a', 'court-b']), false);
  assert.equal(preferredVenueSaveMatches(saved, 'ir-tehran', ['court-a']), false);
  assert.equal(preferredVenueSaveMatches({ location: saved.location }, 'ir-tehran', []), true);
});
