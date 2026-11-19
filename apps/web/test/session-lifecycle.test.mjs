import test from 'node:test';
import assert from 'node:assert/strict';
import {
  setAccountIdentity,
  announceSessionChange,
  accountChangedEvent,
  sessionInvalidatedEvent,
} from '../src/lib/session-lifecycle.ts';

test('account lifecycle identifies rotation/account changes, deduplicates reads and invalidates without credentials', () => {
  const previousWindow = globalThis.window;
  const target = new EventTarget();
  globalThis.window = target;
  const changes = [];
  let invalidated = 0;
  target.addEventListener(accountChangedEvent, (event) => changes.push(event.detail));
  target.addEventListener(sessionInvalidatedEvent, () => invalidated++);
  try {
    setAccountIdentity({ userId: 'one', sessionId: 's1' });
    setAccountIdentity({ userId: 'one', sessionId: 's1' });
    setAccountIdentity({ userId: 'one', sessionId: 's2' });
    setAccountIdentity({ userId: 'two', sessionId: 's3' });
    announceSessionChange();
    assert.equal(changes.length, 4);
    assert.equal(invalidated, 1);
    assert.deepEqual(changes[1], {
      previous: { userId: 'one', sessionId: 's1' },
      current: { userId: 'one', sessionId: 's2' },
    });
    assert.equal(changes[3].current, null);
    assert.equal(JSON.stringify(changes).includes('token'), false);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});
