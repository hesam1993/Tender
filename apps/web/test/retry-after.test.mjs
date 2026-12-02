import test from 'node:test';
import assert from 'node:assert/strict';
import { retryAfterSeconds, remainingRetrySeconds } from '../src/lib/auth-email-request.ts';

test('server retry seconds and hourly limits take priority over the fallback', () => {
  assert.equal(retryAfterSeconds('3600', 60), 3600);
  assert.equal(retryAfterSeconds(null, 3539), 3539);
  assert.equal(retryAfterSeconds('0', undefined), 0);
});
test('older servers and malformed retry metadata retain the approved one-minute fallback', () => {
  for (const header of [null, '', '-1', 'NaN', '1.5'])
    assert.equal(retryAfterSeconds(header, 'invalid'), 60);
  assert.equal(retryAfterSeconds(null, -1), 60);
});
test('HTTP-date retry values are converted to relative delays and expire safely', () => {
  const now = Date.parse('2026-11-12T10:00:00Z');
  assert.equal(retryAfterSeconds('Thu, 12 Nov 2026 10:01:00 GMT', undefined, 60, now), 60);
  assert.equal(retryAfterSeconds('Thu, 12 Nov 2026 09:59:00 GMT', undefined, 60, now), 0);
});
test('countdown uses elapsed wall time after delayed ticks and never becomes negative', () => {
  const deadline = 100000;
  assert.equal(remainingRetrySeconds(deadline, 40000), 60);
  assert.equal(remainingRetrySeconds(deadline, 41000), 59);
  assert.equal(remainingRetrySeconds(deadline, 99001), 1);
  assert.equal(remainingRetrySeconds(deadline, 100000), 0);
  assert.equal(remainingRetrySeconds(deadline, 200000), 0);
});
