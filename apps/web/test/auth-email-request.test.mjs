import test from 'node:test';
import assert from 'node:assert/strict';
import { authAccepted } from '@tender/contracts';
import { createAuthEmailRequest } from '../src/lib/auth-email-request.ts';
const reply = (json, status = 202, headers = {}) =>
  new Response(JSON.stringify(json), { status, headers });
for (const policy of ['optional', 'required']) {
  test(`${policy} accepted bodies retain old-server fallback and authoritative waits`, async () => {
    for (const [body, headers, wait] of [
      [authAccepted, {}, 60],
      [{ ...authAccepted, retryAfter: 3500 }, {}, 3500],
      [{ ...authAccepted, retryAfter: 60 }, { 'Retry-After': '3600' }, 3600],
    ]) {
      const flow = createAuthEmailRequest(policy, async () => reply(body, 202, headers));
      assert.deepEqual(await flow.submit('/request', {}), { status: 'accepted', retryAfter: wait });
    }
  });
}
test('malformed accepted replies retain distinct verification and recovery behavior', async () => {
  for (const [policy, result] of [
    ['optional', { status: 'accepted', retryAfter: 60 }],
    ['required', { status: 'unavailable' }],
  ]) {
    for (const response of [
      () => reply({ bad: true }),
      () => new Response('invalid json', { status: 202 }),
    ]) {
      const flow = createAuthEmailRequest(policy, async () => response());
      assert.deepEqual(await flow.submit('/request', {}), result);
    }
  }
});
test('limited replies use header/body waits and legacy fallback even when JSON is malformed', async () => {
  for (const [response, wait] of [
    [() => reply({ retryAfter: 300 }, 429), 300],
    [() => new Response('invalid', { status: 429, headers: { 'Retry-After': '450' } }), 450],
    [() => reply({}, 429), 60],
  ]) {
    const flow = createAuthEmailRequest('required', async () => response());
    assert.deepEqual(await flow.submit('/request', {}), { status: 'limited', retryAfter: wait });
  }
});
test('HTTP and network failures remain distinct and retryable', async () => {
  for (const [send, expected] of [
    [async () => reply({}, 503), 'failed'],
    [
      async () => {
        throw new Error('offline');
      },
      'unavailable',
    ],
  ]) {
    let failing = true;
    const flow = createAuthEmailRequest('required', (...args) =>
      failing ? send(...args) : Promise.resolve(reply(authAccepted)),
    );
    assert.deepEqual(await flow.submit('/request', {}), { status: expected });
    failing = false;
    assert.equal((await flow.submit('/request', {})).status, 'accepted');
  }
});
test('duplicate submissions stay blocked until settlement; feedback clearing cannot unlock them', async () => {
  let settle,
    calls = 0;
  const flow = createAuthEmailRequest('optional', async (_path, init) => {
    calls++;
    assert.equal(init.cache, 'no-store');
    assert.equal(init.method, 'POST');
    return new Promise((resolve) => {
      settle = resolve;
    });
  });
  const states = [];
  const unsubscribe = flow.subscribe(() => states.push(flow.status()));
  const pending = flow.submit('/request', { email: 'player@example.test' });
  flow.clearFeedback();
  assert.equal(flow.status(), 'pending');
  assert.equal(await flow.submit('/request', {}), null);
  assert.equal(calls, 1);
  settle(reply(authAccepted));
  await pending;
  assert.deepEqual(states, ['pending', 'accepted']);
  unsubscribe();
  flow.clearFeedback();
  assert.equal(flow.status(), 'idle');
  assert.deepEqual(states, ['pending', 'accepted']);
});
