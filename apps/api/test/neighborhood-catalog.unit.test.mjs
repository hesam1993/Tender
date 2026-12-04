import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogLocationQuerySchema, catalogLocationSchema } from '@tender/contracts';

test('location validation accepts only an optional stable neighborhood ID', () => {
  assert.deepEqual(catalogLocationQuerySchema.parse({}), {});
  assert.deepEqual(catalogLocationQuerySchema.parse({ neighborhoodId: 'ir-tehran-area-a' }), {
    neighborhoodId: 'ir-tehran-area-a',
  });
  assert.equal(
    catalogLocationQuerySchema.safeParse({ neighborhoodId: 'محله واردشده' }).success,
    false,
  );
  assert.equal(
    catalogLocationQuerySchema.safeParse({ neighborhoodId: ['first', 'second'] }).success,
    false,
  );
  assert.equal(catalogLocationQuerySchema.safeParse({ cityId: 'ir-karaj' }).success, false);
  assert.deepEqual(
    catalogLocationSchema.parse({ city: { id: 'ir-karaj', label: 'کرج' }, neighborhood: null }),
    {
      city: { id: 'ir-karaj', label: 'کرج' },
      neighborhood: null,
    },
  );
});
