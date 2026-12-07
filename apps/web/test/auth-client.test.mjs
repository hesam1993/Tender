import test from 'node:test';
import assert from 'node:assert/strict';
import {
  readAccount,
  requestPasswordRecovery,
  requestSignupEmail,
  verifyEmail,
} from '../src/lib/auth-client.ts';

const failures = [
  [
    'network error',
    async () => {
      throw new TypeError('Connection failed');
    },
  ],
  ['unavailable response', async () => Response.json({}, { status: 503 })],
  ['malformed success', async () => Response.json({ bad: true }, { status: 202 })],
];

test('signup needs an accepted response and resend retains authoritative retry metadata', async (t) => {
  const signup = { email: 'player@example.test', password: 'Abcdef1!' };
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ status: 'unavailable' }, { status: 200 }),
  );
  assert.deepEqual(await requestSignupEmail({ path: 'sign-up', data: signup }), {
    status: 'connection-failed',
  });
  fetch.mock.mockImplementation(async () =>
    Response.json({ status: 'accepted', message: '' }, { status: 202 }),
  );
  assert.deepEqual(await requestSignupEmail({ path: 'sign-up', data: signup }), {
    status: 'accepted',
    retryAfter: undefined,
    retryAfterHeader: null,
  });
  fetch.mock.mockImplementation(async () =>
    Response.json({ retryAfter: 240 }, { status: 429, headers: { 'Retry-After': '300' } }),
  );
  assert.deepEqual(
    await requestSignupEmail({ path: 'verification-requests', data: { email: signup.email } }),
    {
      status: 'rate-limited',
      retryAfter: 240,
      retryAfterHeader: '300',
    },
  );
});

test('password recovery distinguishes server rejection, malformed data, and network failures', async (t) => {
  for (const [label, fetch] of failures) {
    await t.test(label, async (t) => {
      t.mock.method(globalThis, 'fetch', fetch);
      assert.deepEqual(await requestPasswordRecovery({ email: 'player@example.test' }), {
        status: label === 'unavailable response' ? 'failed' : 'connection-failed',
      });
    });
  }
  await t.test('accepted and rate-limited requests retain their retry metadata', async (t) => {
    const fetch = t.mock.method(globalThis, 'fetch', async () =>
      Response.json({ status: 'accepted', message: '', retryAfter: 75 }, { status: 202 }),
    );
    assert.deepEqual(await requestPasswordRecovery({ email: 'player@example.test' }), {
      status: 'accepted',
      retryAfter: 75,
      retryAfterHeader: null,
    });
    fetch.mock.mockImplementation(async () =>
      Response.json({ retryAfter: 240 }, { status: 429, headers: { 'Retry-After': '300' } }),
    );
    assert.deepEqual(await requestPasswordRecovery({ email: 'player@example.test' }), {
      status: 'rate-limited',
      retryAfter: 240,
      retryAfterHeader: '300',
    });
  });
});

test('verification allows retry after transport, server, or response failures', async (t) => {
  for (const [label, fetch] of failures) {
    await t.test(label, async (t) => {
      t.mock.method(globalThis, 'fetch', fetch);
      assert.equal(await verifyEmail('A'.repeat(43)), 'unavailable');
    });
  }
  await t.test('a definitive rejected proof differs from an unavailable request', async (t) => {
    const fetch = t.mock.method(globalThis, 'fetch', async () =>
      Response.json({ verified: false }),
    );
    assert.equal(await verifyEmail('A'.repeat(43)), 'invalid');
    fetch.mock.mockImplementation(async () => Response.json({ verified: true }));
    assert.equal(await verifyEmail('A'.repeat(43)), 'verified');
  });
});

test('account lookup failures are distinct from an unauthorized session', async (t) => {
  for (const [label, fetch] of failures) {
    await t.test(label, async (t) => {
      t.mock.method(globalThis, 'fetch', fetch);
      const signal = new AbortController().signal;
      await assert.rejects(readAccount(false, signal));
      await assert.rejects(readAccount(true, signal));
    });
  }
  await t.test('401 means the account needs sign-in', async (t) => {
    t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 401 }));
    const signal = new AbortController().signal;
    assert.equal(await readAccount(false, signal), null);
    assert.equal(await readAccount(true, signal), null);
  });
});
