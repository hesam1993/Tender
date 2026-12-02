import {
  passwordResetResultSchema,
  passwordChangeResultSchema,
  type CurrentAccount,
  signInResultSchema,
  signOutResultSchema,
  type SignOutContext,
  type SignOutIntent,
} from '@tender/contracts';
import type { SignOutStore } from './sign-out-store';
export type SignOutStatus = 'checking' | 'ready' | 'pending' | 'storage-error' | 'signed-out';
export class SignOutBlocked extends Error {}
export class ResetCommittedLocallyBlocked extends Error {}
export class PasswordChangeSessionChanged extends Error {}
export class SessionManagementSessionChanged extends Error {}
export class PasswordChangeCommittedBlocked extends Error {}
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
  let resetInvalidation: { userId: string; incomingSessionInvalidated: boolean } | undefined;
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
  async function applyResetInvalidation() {
    if (!resetInvalidation) return;
    try {
      await deps.store.invalidateReset(
        resetInvalidation.userId,
        resetInvalidation.incomingSessionInvalidated,
      );
      resetInvalidation = undefined;
    } catch {
      set('storage-error');
      throw new ResetCommittedLocallyBlocked('Server reset committed; local invalidation pending');
    }
  }
  async function drain() {
    await applyResetInvalidation();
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
    withSession: <T>(
      expected: SignOutContext,
      load: () => Promise<{ account: CurrentAccount; context: SignOutContext } | null>,
      action: () => Promise<T>,
    ) =>
      exclusive(async () => {
        const check = async () => {
          const state = await drain();
          if (state.signedOut) throw new SignOutBlocked('Signed out');
          const current = await load();
          if (
            !current ||
            current.context.userId !== expected.userId ||
            current.context.sessionId !== expected.sessionId ||
            current.context.installationId !== expected.installationId
          )
            throw new SessionManagementSessionChanged('Session settings actor changed');
          const after = await drain();
          if (after.signedOut) throw new SignOutBlocked('Signed out');
        };
        await check();
        try {
          const value = await action();
          await check();
          return value;
        } catch (error) {
          await drain();
          throw error;
        }
      }),
    changePassword: (
      expected: SignOutContext,
      load: () => Promise<{ account: CurrentAccount; context: SignOutContext } | null>,
      action: () => Promise<Response>,
    ) =>
      exclusive(async () => {
        const before = await drain();
        if (before.signedOut) throw new SignOutBlocked('Signed out');
        const current = await load();
        if (
          !current ||
          current.context.userId !== expected.userId ||
          current.context.sessionId !== expected.sessionId ||
          current.context.installationId !== expected.installationId
        )
          throw new PasswordChangeSessionChanged('Form session changed');
        // Ensure storage works before sending; never clear a pending intent or signed-out latch.
        try {
          await deps.store.remember(current.context);
        } catch {
          set('storage-error');
          throw new SignOutBlocked('Auth storage unavailable');
        }
        const admitted = await drain();
        if (admitted.signedOut) throw new SignOutBlocked('Signed out');
        let committed = false;
        try {
          const response = await action();
          const result = passwordChangeResultSchema.parse(await response.json());
          if (!response.ok && !(response.status === 409 && result.status === 'session-changed'))
            throw new Error('Password change unavailable');
          committed = result.status === 'changed';
          if (result.status === 'changed' || result.status === 'session-changed') deps.changed();
          if (
            result.status === 'changed' &&
            (result.previousSessionId !== expected.sessionId ||
              result.session.id === expected.sessionId ||
              result.context.sessionId !== result.session.id ||
              result.context.userId !== expected.userId ||
              result.context.installationId !== expected.installationId)
          )
            throw new Error('Mismatched rotation acknowledgment');
          const state = await drain();
          if (state.signedOut) throw new SignOutBlocked('Signed out');
          if (result.status === 'changed') {
            const fresh = await load();
            if (
              !fresh ||
              fresh.context.sessionId !== result.session.id ||
              fresh.context.userId !== expected.userId ||
              fresh.context.installationId !== expected.installationId
            )
              throw new Error('Rotated session unavailable');
            try {
              await deps.store.remember(fresh.context);
            } catch {
              set('storage-error');
              throw new SignOutBlocked('Auth storage unavailable');
            }
            const after = await drain();
            if (after.signedOut) throw new SignOutBlocked('Signed out');
          }
          return result;
        } catch (error) {
          deps.changed();
          if (committed)
            throw new PasswordChangeCommittedBlocked(
              'Server change committed; restoration blocked',
            );
          // An unconfirmed response can still have committed. Pending logout remains authoritative.
          await drain();
          throw error;
        }
      }),
    resetPassword: (action: () => Promise<Response>) =>
      exclusive(async () => {
        // Public proof authorization may proceed while logout is pending; never acknowledge it here.
        await applyResetInvalidation();
        await read();
        let response: Response;
        try {
          response = await action();
        } catch (error) {
          // A lost acknowledgment can follow a real commit. Reauthorize every mounted reader.
          deps.changed();
          throw error;
        }
        if (response.ok) {
          const result = passwordResetResultSchema.safeParse(
            await response
              .clone()
              .json()
              .catch(() => null),
          );
          if (result.success && result.data.status === 'reset') {
            resetInvalidation = result.data;
            // Invalidate mounted private readers before awaiting persistence.
            set('checking');
            deps.changed();
            try {
              await applyResetInvalidation();
              const state = await read();
              set(
                state.pending.length || volatile.size
                  ? 'pending'
                  : state.signedOut
                    ? 'signed-out'
                    : 'ready',
              );
            } catch {
              set('storage-error');
              throw new ResetCommittedLocallyBlocked(
                'Server reset committed; local state unavailable',
              );
            }
          }
        }
        // Invalid/malformed replies can also hide a commit; hints never grant authority.
        deps.changed();
        return response;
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
