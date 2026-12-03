import assert from 'node:assert/strict';
import test from 'node:test';
import { displayNameSchema } from '@tender/contracts';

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
