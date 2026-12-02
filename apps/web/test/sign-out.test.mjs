import test from 'node:test';
import assert from 'node:assert/strict';
import { createSignOutCoordinator, SignOutBlocked } from '../src/lib/sign-out-machine.ts';
const origin = {
  installationId: 'a1109f7c-1f5c-4198-a43c-b1aef3a0e782',
  userId: 'actor',
  sessionId: 'session-a',
};
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
function fixture() {
  const state = { version: 1, signedOut: false, context: origin, pending: [] };
  let storageFail = false,
    sendFail = false;
  const sent = [];
  const events = [];
  let tail = Promise.resolve();
  const check = () => {
    if (storageFail) throw new Error('Storage denied');
  };
  const store = {
    read: async () => {
      check();
      return structuredClone(state);
    },
    add: async (intent) => {
      check();
      if (!state.pending.some((item) => item.operationId === intent.operationId))
        state.pending.push(intent);
    },
    acknowledge: async (intent) => {
      check();
      state.pending = state.pending.filter((item) => item.operationId !== intent.operationId);
      state.signedOut = true;
    },
    remember: async (context) => {
      check();
      state.context = context;
    },
    invalidateReset: async (userId, incoming) => {
      check();
      if (state.context?.userId === userId || incoming) {
        state.signedOut = true;
        state.context = null;
      }
    },
    signedIn: async () => {
      check();
      state.signedOut = false;
    },
  };
  const exclusive = async (action) => {
    const before = tail;
    const gate = deferred();
    tail = gate.promise;
    await before;
    try {
      return await action();
    } finally {
      gate.resolve();
    }
  };
  const deps = {
    store,
    exclusive,
    send: async (intent) => {
      sent.push(intent);
      if (sendFail) throw new Error('Offline');
      return { ...intent, status: 'signed-out' };
    },
    emergency: () => {},
    notify: (status) => events.push(status),
    changed: () => events.push('changed'),
  };
  return {
    state,
    sent,
    events,
    deps,
    coordinator: createSignOutCoordinator(deps),
    storage: (value) => {
      storageFail = value;
    },
    offline: (value) => {
      sendFail = value;
    },
  };
}
test('offline sign-out locks immediately, persists public IDs and resumes after reload before access', async () => {
  const f = fixture();
  f.offline(true);
  const pending = f.coordinator.begin(origin);
  assert.equal(f.coordinator.status(), 'pending');
  await assert.rejects(pending, SignOutBlocked);
  assert.equal(f.state.pending.length, 1);
  assert.deepEqual(Object.keys(f.state.pending[0]).sort(), [
    'installationId',
    'operationId',
    'sessionId',
    'userId',
    'version',
  ]);
  const reloaded = createSignOutCoordinator(f.deps);
  await assert.rejects(
    reloaded.access(async () => assert.fail('private access')),
    SignOutBlocked,
  );
  f.offline(false);
  await reloaded.probe();
  assert.equal(f.state.pending.length, 0);
  assert.equal(reloaded.status(), 'signed-out');
  await assert.rejects(
    reloaded.access(async () => assert.fail('must sign in again')),
    SignOutBlocked,
  );
});
test('storage failures never call the server or grant access; volatile intent is retained for recovery', async () => {
  const f = fixture();
  f.storage(true);
  await assert.rejects(f.coordinator.begin(origin), SignOutBlocked);
  assert.equal(f.coordinator.status(), 'storage-error');
  assert.equal(f.sent.length, 0);
  await assert.rejects(
    createSignOutCoordinator(f.deps).access(async () => assert.fail('private access')),
    SignOutBlocked,
  );
  f.storage(false);
  await f.coordinator.probe();
  assert.equal(f.sent.length, 1);
  assert.equal(f.state.pending.length, 0);
});
test('forged or mismatched acknowledgments cannot clear an originating intent', async () => {
  const f = fixture();
  const c = createSignOutCoordinator({
    ...f.deps,
    send: async (intent) => ({ ...intent, status: 'signed-out', sessionId: 'another-session' }),
  });
  await assert.rejects(c.begin(origin), SignOutBlocked);
  assert.equal(f.state.pending.length, 1);
  assert.equal(f.state.signedOut, false);
});
test('a late account response cannot restore access after an immediate local sign-out lock', async () => {
  const f = fixture();
  const gate = deferred();
  const entered = deferred();
  const access = f.coordinator.access(async () => {
    entered.resolve();
    await gate.promise;
    return 'private account';
  });
  await entered.promise;
  const logout = f.coordinator.begin(origin);
  gate.resolve();
  await assert.rejects(access, SignOutBlocked);
  await logout;
  assert.equal(f.coordinator.status(), 'signed-out');
});
test('cross-tab retries serialize, retain newer intents, and sign-in waits for committed logout acknowledgments', async () => {
  const f = fixture();
  const gate = deferred();
  const entered = deferred();
  let first = true;
  const deps = {
    ...f.deps,
    send: async (intent) => {
      if (first) {
        first = false;
        entered.resolve();
        await gate.promise;
      }
      return f.deps.send(intent);
    },
  };
  const a = createSignOutCoordinator(deps),
    b = createSignOutCoordinator(deps);
  const logoutA = a.begin(origin);
  await entered.promise;
  const logoutB = b.begin({ ...origin, sessionId: 'session-b' });
  let signins = 0;
  const signin = b.signIn(async () => {
    signins++;
    return new Response(JSON.stringify({ status: 'signed-in', destination: '/account' }), {
      status: 200,
    });
  });
  assert.equal(signins, 0);
  gate.resolve();
  await Promise.all([logoutA, logoutB, signin]);
  assert.equal(f.state.pending.length, 0);
  assert.equal(f.sent.length, 2);
  assert.equal(signins, 1);
  assert.equal(f.state.signedOut, false);
  assert.deepEqual(
    new Set(f.sent.map((intent) => intent.sessionId)),
    new Set(['session-a', 'session-b']),
  );
});
test('an unverified credential response cannot clear the signed-out access lock', async () => {
  const f = fixture();
  await f.coordinator.begin(origin);
  await f.coordinator.signIn(
    async () =>
      new Response(
        JSON.stringify({ status: 'verification-required', destination: '/verification-request' }),
        { status: 200 },
      ),
  );
  assert.equal(f.state.signedOut, true);
});

test('missing cross-tab coordination fails closed with retryable storage feedback', async () => {
  const f = fixture();
  let denied = true;
  const coordinator = createSignOutCoordinator({
    ...f.deps,
    exclusive: async (action) => {
      if (denied) throw new Error('Coordination unavailable');
      return f.deps.exclusive(action);
    },
  });
  await assert.rejects(coordinator.begin(origin));
  assert.equal(coordinator.status(), 'storage-error');
  assert.equal(f.sent.length, 0);
  denied = false;
  await coordinator.probe();
  assert.equal(f.sent.length, 1);
  assert.equal(coordinator.status(), 'signed-out');
});

const resetResponse = (userId = 'actor', incomingSessionInvalidated = true) =>
  new Response(
    JSON.stringify({ status: 'reset', destination: '/signin', userId, incomingSessionInvalidated }),
  );
test('public reset preserves pending logout and latches while targeting only the proof owner', async () => {
  const f = fixture();
  f.offline(true);
  await assert.rejects(f.coordinator.begin(origin));
  const before = structuredClone(f.state.pending);
  await f.coordinator.resetPassword(async () => resetResponse());
  assert.deepEqual(f.state.pending, before);
  assert.equal(f.state.signedOut, true);
  assert.equal(f.state.context, null);
  assert.equal(f.coordinator.status(), 'pending');
  const b = fixture();
  await b.coordinator.resetPassword(async () => resetResponse('other', false));
  assert.equal(b.state.signedOut, false);
  assert.deepEqual(b.state.context, origin);
  b.state.signedOut = true;
  await b.coordinator.resetPassword(async () => resetResponse('other', false));
  assert.equal(b.state.signedOut, true);
});
test('cookie-changing reset serializes with sign-in and fails closed on storage loss', async () => {
  const f = fixture(),
    gate = deferred(),
    entered = deferred();
  const reset = f.coordinator.resetPassword(async () => {
    entered.resolve();
    await gate.promise;
    return resetResponse();
  });
  await entered.promise;
  let called = false;
  const login = f.coordinator.signIn(async () => {
    called = true;
    return new Response(JSON.stringify({ status: 'signed-in', destination: '/account' }));
  });
  assert.equal(called, false);
  gate.resolve();
  await Promise.all([reset, login]);
  assert.equal(called, true);
  assert.equal(f.state.signedOut, false);
  f.storage(true);
  await assert.rejects(
    f.coordinator.resetPassword(async () => assert.fail('sent without storage')),
  );
  f.storage(false);
  await assert.rejects(
    f.coordinator.resetPassword(async () => {
      f.storage(true);
      return resetResponse();
    }),
  );
  await assert.rejects(
    f.coordinator.access(async () => assert.fail('access after local invalidation failure')),
  );
  f.storage(false);
  await f.coordinator.probe();
  assert.equal(f.state.signedOut, true);
});

const changeResponse = (context = { ...origin, sessionId: 'rotated' }) =>
  new Response(
    JSON.stringify({
      status: 'changed',
      destination: '/account',
      previousSessionId: origin.sessionId,
      session: {
        id: context.sessionId,
        expiresAt: '2026-12-20T00:00:00.000Z',
        renewedAt: '2026-11-20T00:00:00.000Z',
      },
      context,
    }),
  );
const loaded = (context = origin) => ({ account: {}, context });
test('authenticated change preflight rejects switched sessions and pending/signed-out state without sending', async () => {
  const f = fixture();
  let calls = 0;
  const send = async () => {
    calls++;
    return changeResponse();
  };
  await assert.rejects(
    f.coordinator.changePassword(origin, async () => loaded({ ...origin, userId: 'B' }), send),
  );
  assert.equal(calls, 0);
  f.offline(true);
  await assert.rejects(f.coordinator.begin(origin));
  await assert.rejects(f.coordinator.changePassword(origin, async () => loaded(), send));
  assert.equal(calls, 0);
  f.offline(false);
  await f.coordinator.probe();
  await assert.rejects(f.coordinator.changePassword(origin, async () => loaded(), send));
  assert.equal(calls, 0);
});
test('change stores exact rotated context and never clears latch or pending logout created during submission', async () => {
  const f = fixture();
  let reads = 0;
  const result = await f.coordinator.changePassword(
    origin,
    async () => loaded(reads++ ? { ...origin, sessionId: 'rotated' } : origin),
    async () => changeResponse(),
  );
  assert.equal(result.status, 'changed');
  assert.equal(f.state.context.sessionId, 'rotated');
  const b = fixture(),
    gate = deferred(),
    entered = deferred();
  let loads = 0;
  const changing = b.coordinator.changePassword(
    origin,
    async () => {
      loads++;
      return loaded();
    },
    async () => {
      entered.resolve();
      await gate.promise;
      return changeResponse();
    },
  );
  await entered.promise;
  const logout = b.coordinator.begin(origin);
  gate.resolve();
  await assert.rejects(changing);
  await logout;
  assert.equal(b.state.signedOut, true);
  assert.equal(loads, 1);
  assert.equal(b.sent[0].sessionId, origin.sessionId);
});
test('change keeps the mutex until slow response settlement; storage failure after commit is explicit and recoverable', async () => {
  const f = fixture(),
    gate = deferred(),
    entered = deferred();
  let signins = 0,
    reads = 0;
  const changing = f.coordinator.changePassword(
    origin,
    async () => loaded(reads++ ? { ...origin, sessionId: 'rotated' } : origin),
    async () => {
      entered.resolve();
      await gate.promise;
      return changeResponse();
    },
  );
  await entered.promise;
  const signin = f.coordinator.signIn(async () => {
    signins++;
    return new Response(
      JSON.stringify({ status: 'verification-required', destination: '/verification-request' }),
    );
  });
  assert.equal(signins, 0);
  gate.resolve();
  await changing;
  await signin;
  assert.equal(signins, 1);
  const b = fixture();
  await assert.rejects(
    b.coordinator.changePassword(
      origin,
      async () => loaded(),
      async () => {
        b.storage(true);
        return changeResponse();
      },
    ),
    /committed/,
  );
  assert.equal(b.coordinator.status(), 'storage-error');
  b.storage(false);
  await b.coordinator.probe();
});
test('malformed/lost change acknowledgment invalidates readers without inventing success or replaying a password', async () => {
  for (const reply of [
    async () => {
      throw new Error('lost response');
    },
    async () => new Response('{}'),
    async () => changeResponse({ ...origin, userId: 'B', sessionId: 'rotated' }),
  ]) {
    const f = fixture();
    let sent = 0;
    await assert.rejects(
      f.coordinator.changePassword(
        origin,
        async () => loaded(),
        async () => {
          sent++;
          return reply();
        },
      ),
    );
    assert.equal(sent, 1);
    assert.ok(f.events.includes('changed'));
    assert.equal(f.state.signedOut, false);
    assert.equal(f.state.pending.length, 0);
  }
});

test('session settings rejects stale actors and pending logout before sending another-session operations', async () => {
  const f = fixture();
  const load = async () => ({
    account: { user: { id: origin.userId }, session: { id: origin.sessionId } },
    context: origin,
  });
  let sends = 0;
  assert.equal(
    await f.coordinator.withSession(origin, load, async () => {
      sends++;
      return 'listed';
    }),
    'listed',
  );
  const switched = { ...origin, sessionId: 'new-session' };
  await assert.rejects(
    f.coordinator.withSession(
      origin,
      async () => ({ context: switched }),
      async () => {
        sends++;
      },
    ),
  );
  assert.equal(sends, 1);
  f.state.signedOut = true;
  await assert.rejects(
    f.coordinator.withSession(origin, load, async () => {
      sends++;
    }),
    SignOutBlocked,
  );
  assert.equal(sends, 1);
});

test('session settings waits for settlement, blocks restoration after queued logout and preserves storage failures', async () => {
  const f = fixture(),
    gate = deferred(),
    entered = deferred();
  const load = async () => ({
    account: { user: { id: origin.userId }, session: { id: origin.sessionId } },
    context: origin,
  });
  const operation = f.coordinator.withSession(origin, load, async () => {
    entered.resolve();
    await gate.promise;
    return 'private list';
  });
  await entered.promise;
  const logout = f.coordinator.begin(origin);
  assert.equal(f.coordinator.status(), 'pending');
  gate.resolve();
  await assert.rejects(operation, SignOutBlocked);
  await logout;
  assert.equal(f.state.signedOut, true);
  assert.equal(f.sent.length, 1);
  const g = fixture();
  g.storage(true);
  await assert.rejects(
    g.coordinator.withSession(origin, load, async () => assert.fail('must not send')),
    SignOutBlocked,
  );
  const h = fixture();
  let reads = 0;
  await assert.rejects(
    h.coordinator.withSession(
      origin,
      async () => {
        reads++;
        return reads === 1 ? await load() : { context: { ...origin, userId: 'new-owner' } };
      },
      async () => 'old account list',
    ),
  );
});
