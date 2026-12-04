import test from 'node:test';
import assert from 'node:assert/strict';
import { cityCatalogQuerySchema, normalizeLocationSearch } from '@tender/contracts';

test('city search handles Persian and Arabic spelling variants and keeps literal punctuation', () => {
  assert.equal(normalizeLocationSearch('  كَ ر‌ج '), 'کرج');
  assert.equal(normalizeLocationSearch('شـيراز'), 'شیراز');
  assert.equal(normalizeLocationSearch('SHIRAZ'), 'shiraz');
  assert.equal(normalizeLocationSearch('%'), '%');
});

test('city pagination only accepts bounded limits and stable-ID cursors', () => {
  assert.deepEqual(cityCatalogQuerySchema.parse({ limit: '2', after: 'ir-karaj' }), {
    limit: 2,
    after: 'ir-karaj',
  });
  for (const invalid of [
    { limit: '0' },
    { limit: '31' },
    { limit: ['1', '2'] },
    { limit: '2e1' },
    { after: 'تهران' },
    { q: 'a'.repeat(121) },
    { extra: 'unexpected' },
  ]) {
    assert.equal(cityCatalogQuerySchema.safeParse(invalid).success, false);
  }
});
