import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

async function loadProfileClient() {
  const client = new URL('../src/lib/player-profile-client.ts', import.meta.url).href;
  // The actual coordinator requires browser locking and storage. These tests exercise HTTP parsing.
  const machine = new URL('../src/lib/sign-out-machine.ts', import.meta.url).href;
  const allowAccess = `
    export { SignOutBlocked } from ${JSON.stringify(machine)};
    export const signOutCoordinator = { access: (action) => action() };
  `;
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === './sign-out-coordinator' && context.parentURL === client) {
        return {
          url: `data:text/javascript,${encodeURIComponent(allowAccess)}`,
          shortCircuit: true,
        };
      }
      return nextResolve(specifier, context);
    },
  });
  try {
    return await import(client);
  } finally {
    hooks.deregister();
  }
}

const { requestPlayerProfile } = await loadProfileClient();
const update = { version: 3, playingLevel: 'advanced' };
const request = () => requestPlayerProfile('account-session', new AbortController().signal, update);
const profile = {
  version: 4,
  displayName: 'Sara',
  playingLevel: 'intermediate',
  complete: false,
  missingFields: ['location'],
};

test('a definite client rejection remains rejected with unreadable or invalid error data', async (t) => {
  const fetch = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response('Bad request', { status: 400 }),
  );
  assert.deepEqual(await request(), { status: 'rejected' });
  fetch.mock.mockImplementation(async () => new Response('Conflict', { status: 409 }));
  assert.deepEqual(await request(), { status: 'rejected' });
  fetch.mock.mockImplementation(async () =>
    Response.json({ status: 'profile-conflict', profile: {} }, { status: 409 }),
  );
  assert.deepEqual(await request(), { status: 'rejected' });
});

test('the client retains valid conflict profiles and session-change signals', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ status: 'profile-conflict', profile }, { status: 409 }),
  );
  assert.deepEqual(await request(), { status: 'profile-conflict', profile });
  fetch.mock.mockImplementation(async () =>
    Response.json({ status: 'session-changed' }, { status: 409 }),
  );
  assert.deepEqual(await request(), { status: 'session-changed' });
});

test('an unreadable success or transport failure leaves the write uncertain', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('Bad profile'));
  assert.deepEqual(await request(), { status: 'unavailable' });
  fetch.mock.mockImplementation(async () => {
    throw new TypeError('Connection failed');
  });
  assert.deepEqual(await request(), { status: 'unavailable' });
});
