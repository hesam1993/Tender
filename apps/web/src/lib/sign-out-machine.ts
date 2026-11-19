import {
  signInResultSchema,
  signOutResultSchema,
  type SignOutContext,
  type SignOutIntent,
} from '@tender/contracts';
import type { SignOutStore } from './sign-out-store';
export type SignOutStatus = 'checking' | 'ready' | 'pending' | 'storage-error' | 'signed-out';
export class SignOutBlocked extends Error {}
export interface CoordinatorDependencies {
  store: SignOutStore;
  exclusive: <T>(action: () => Promise<T>) => Promise<T>;
  send: (intent: SignOutIntent) => Promise<unknown>;
  notify: (status: SignOutStatus) => void;
  emergency: (intent: SignOutIntent) => void;
  changed: () => void;
}
export function createSignOutCoordinator(deps: CoordinatorDependencies) {
  let status: SignOutStatus = 'checking';
  const volatile = new Map<string, SignOutIntent>();
  const set = (next: SignOutStatus) => {
    if (status !== next) {
      status = next;
      deps.notify(next);
    }
  };
  const read = async () => {
    try {
      return await deps.store.read();
    } catch {
      set('storage-error');
      throw new SignOutBlocked('Auth storage unavailable');
    }
  };
  async function drain() {
    for (const intent of volatile.values()) {
      try {
        await deps.store.add(intent);
        volatile.delete(intent.operationId);
        deps.changed();
      } catch {
        set('storage-error');
        throw new SignOutBlocked('Pending logout could not be persisted');
      }
    }
    let state = await read();
    while (state.pending.length) {
      set('pending');
      const intent = state.pending[0]!;
      // Persist fallback-recovered intents before touching the server.
      try {
        await deps.store.add(intent);
      } catch {
        set('storage-error');
        throw new SignOutBlocked('Pending logout storage unavailable');
      }
      try {
        const ack = signOutResultSchema.parse(await deps.send(intent));
        if (
          ack.operationId !== intent.operationId ||
          ack.userId !== intent.userId ||
          ack.sessionId !== intent.sessionId ||
          ack.installationId !== intent.installationId
        )
          throw new Error('Mismatched logout acknowledgment');
      } catch {
        set('pending');
        throw new SignOutBlocked('Server sign-out pending');
      }
      try {
        await deps.store.acknowledge(intent);
      } catch {
        set('storage-error');
        throw new SignOutBlocked('Logout acknowledgment could not be persisted');
      }
      deps.changed();
      state = await read();
    }
    set(state.signedOut ? 'signed-out' : 'ready');
    return state;
  }
  async function exclusive<T>(action: () => Promise<T>) {
    let acquired = false;
    try {
      return await deps.exclusive(() => {
        acquired = true;
        return action();
      });
    } catch (error) {
      if (!acquired) set('storage-error');
      throw error;
    }
  }
  return {
    status: () => status,
    hintPending: () => set('pending'),
    hintStorageError: () => set('storage-error'),
    probe: () => exclusive(drain),
    begin(context: SignOutContext) {
      const intent: SignOutIntent = { ...context, version: 1, operationId: crypto.randomUUID() };
      volatile.set(intent.operationId, intent);
      set('pending');
      // The emergency descriptor contains public IDs only, never a login/revocation credential.
      try {
        deps.emergency(intent);
        deps.changed();
      } catch {
        set('storage-error');
      }
      return exclusive(drain);
    },
    access: <T>(action: () => Promise<T>) =>
      exclusive(async () => {
        const before = await drain();
        if (before.signedOut) throw new SignOutBlocked('Signed out');
        const value = await action();
        const after = await drain();
        if (after.signedOut) throw new SignOutBlocked('Signed out');
        return value;
      }),
    signIn: (action: () => Promise<Response>) =>
      exclusive(async () => {
        await drain();
        const response = await action();
        if (response.ok) {
          const result = signInResultSchema.safeParse(
            await response
              .clone()
              .json()
              .catch(() => null),
          );
          if (result.success && result.data.status === 'signed-in') {
            try {
              await deps.store.signedIn();
            } catch {
              set('storage-error');
              throw new SignOutBlocked('Auth storage unavailable');
            }
          }
        }
        await drain();
        return response;
      }),
    remember: async (context: SignOutContext) => {
      try {
        await deps.store.remember(context);
      } catch {
        set('storage-error');
        throw new SignOutBlocked('Auth storage unavailable');
      }
    },
  };
}
