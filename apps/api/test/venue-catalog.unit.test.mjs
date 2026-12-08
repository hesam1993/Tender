import assert from 'node:assert/strict';
import test from 'node:test';
import { catalogVenueSnapshotSchema, venueCatalogQuerySchema } from '@tender/contracts';

test('venue search accepts a structured neighborhood filter and bounded pagination', () => {
  assert.deepEqual(
    venueCatalogQuerySchema.parse({
      q: 'سرو',
      neighborhoodId: 'ir-tehran-r8321834',
      limit: '2',
      after: 'mock-venue-a',
    }),
    {
      q: 'سرو',
      neighborhoodId: 'ir-tehran-r8321834',
      limit: 2,
      after: 'mock-venue-a',
    },
  );
  for (const invalid of [
    { neighborhoodId: ['first', 'second'] },
    { q: '\0' },
    { limit: '31' },
    { city: 'تهران' },
  ])
    assert.equal(venueCatalogQuerySchema.safeParse(invalid).success, false);
});

test('a venue snapshot preserves display values and is independent of live catalog status', () => {
  const city = { id: 'ir-tehran', label: 'تهران' };
  const venue = { id: 'mock-venue-d', label: 'باشگاه آزمایشی نارون', city, neighborhood: null };
  const snapshot = catalogVenueSnapshotSchema.parse({ ...venue, status: 'active' });
  assert.deepEqual(snapshot, venue);
  city.label = 'نام اصلاح‌شده';
  assert.equal(snapshot.city.label, 'تهران');
  assert.equal(catalogVenueSnapshotSchema.safeParse({ ...venue, id: undefined }).success, false);
});
