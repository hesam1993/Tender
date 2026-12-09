import assert from 'node:assert/strict';
import test from 'node:test';
import {
  displayNameSchema,
  profileLocationUpdateSchema,
  profilePlayingLevelUpdateSchema,
  profileWeeklyAvailabilityUpdateSchema,
  profilePlayingGoalsUpdateSchema,
  profileAboutMeUpdateSchema,
} from '@tender/contracts';

test('About me stores up to 300 normalized graphemes and accepts a blank to clear it', () => {
  const aboutMe = 'می‌روم  🎾\n\nCafé <tennis> https://example.test';
  assert.deepEqual(
    profileAboutMeUpdateSchema.parse({
      version: 3,
      aboutMe: '  ' + aboutMe.normalize('NFD') + '  ',
    }),
    { version: 3, aboutMe },
  );
  const family = '👨‍👩‍👧‍👦';
  assert.equal(
    profileAboutMeUpdateSchema.parse({ version: 3, aboutMe: family.repeat(300) }).aboutMe,
    family.repeat(300),
  );
  assert.deepEqual(profileAboutMeUpdateSchema.parse({ version: 3, aboutMe: ' \n ' }), {
    version: 3,
    aboutMe: null,
  });
  for (const invalid of [
    { version: 3, aboutMe: family.repeat(301) },
    { version: 3, aboutMe: 'Tennis\u0000' },
    { version: 3, aboutMe: 'Tennis\uD800' },
    { version: 3, aboutMe, playingGoals: ['singles'] },
    { version: 3 },
  ]) {
    assert.equal(profileAboutMeUpdateSchema.safeParse(invalid).success, false);
  }
});

test('display names preserve Persian half-spaces and count normalized visible characters', () => {
  assert.equal(displayNameSchema.parse('  علی‌رضا  '), 'علی‌رضا');
  assert.equal(displayNameSchema.parse('Sára-۲ O’Neil'), 'Sára-۲ O’Neil');
  assert.equal(displayNameSchema.parse('عَلیرضا'), 'عَلیرضا');
  assert.equal(displayNameSchema.parse('E\u0301'.repeat(40)), 'É'.repeat(40));
  for (const invalid of [
    ' ',
    'ع',
    'A'.repeat(41),
    '۱۲۳',
    '‌علی',
    'علی‌ Sara',
    'Sa‌ra',
    '۲‌علی',
    'علی‌۲',
    'Ali\uFE0F',
    'A\u0483B',
    'A\u20DDB',
    'Ali\nSara',
    'Ali\u202ESara',
    'علی🎾',
  ]) {
    assert.equal(displayNameSchema.safeParse(invalid).success, false, JSON.stringify(invalid));
  }
});

test('playing-level writes require one recognized level and a valid profile version', () => {
  for (const playingLevel of ['beginner', 'intermediate', 'advanced']) {
    const update = { playingLevel, version: 0 };
    assert.deepEqual(profilePlayingLevelUpdateSchema.parse(update), update);
  }
  for (const update of [
    { version: 0 },
    { playingLevel: null, version: 1 },
    { playingLevel: 'professional', version: 1 },
    { playingLevel: 'beginner', version: -1 },
    { playingLevel: 'beginner', version: 2147483648 },
    { playingLevel: 'beginner', version: 1, displayName: 'Sara' },
  ]) {
    assert.equal(profilePlayingLevelUpdateSchema.safeParse(update).success, false);
  }
});

test('a location update accepts only the version, catalog IDs, and explicit confirmation', () => {
  const update = { version: 3, cityId: 'city-a', neighborhoodId: null };
  assert.deepEqual(profileLocationUpdateSchema.parse(update), update);
  assert.deepEqual(
    profileLocationUpdateSchema.parse({
      ...update,
      neighborhoodId: 'area-a',
      confirmNeighborhoodRemoval: true,
    }),
    { ...update, neighborhoodId: 'area-a', confirmNeighborhoodRemoval: true },
  );
  for (const invalid of [
    { ...update, version: -1 },
    { ...update, cityId: '' },
    { ...update, neighborhoodId: 7 },
    { ...update, cityLabel: 'Display label' },
    { ...update, confirmNeighborhoodRemoval: false },
  ]) {
    assert.equal(profileLocationUpdateSchema.safeParse(invalid).success, false);
  }
});

test('playing goals are a nonempty set of recognized IDs', () => {
  const update = {
    version: 3,
    playingGoals: ['doubles', 'singles', 'doubles', 'friendly_practice'],
  };
  assert.deepEqual(profilePlayingGoalsUpdateSchema.parse(update), {
    version: 3,
    playingGoals: ['friendly_practice', 'singles', 'doubles'],
  });
  assert.deepEqual(
    profilePlayingGoalsUpdateSchema.parse({ version: 0, playingGoals: ['technique_practice'] }),
    { version: 0, playingGoals: ['technique_practice'] },
  );
  for (const invalid of [
    { version: 3 },
    { version: 3, playingGoals: [] },
    { version: 3, playingGoals: null },
    { version: 3, playingGoals: ['singles', 'unknown'] },
    { version: -1, playingGoals: ['doubles'] },
    { ...update, displayName: 'Injected' },
  ]) {
    assert.equal(profilePlayingGoalsUpdateSchema.safeParse(invalid).success, false);
  }
});

test('availability accepts a daily window set and keeps time zone and days off the write contract', () => {
  const update = { version: 3, windows: ['evening', 'morning', 'evening', 'afternoon'] };
  assert.deepEqual(profileWeeklyAvailabilityUpdateSchema.parse(update), {
    version: 3,
    windows: ['morning', 'afternoon', 'evening'],
  });
  for (const invalid of [
    { version: 3, windows: [] },
    { version: 3, windows: ['evening', 'midnight'] },
    { version: 3, windows: 'morning' },
    { ...update, timeZone: 'Europe/Rome' },
    { ...update, days: ['saturday'] },
  ]) {
    assert.equal(profileWeeklyAvailabilityUpdateSchema.safeParse(invalid).success, false);
  }
});
