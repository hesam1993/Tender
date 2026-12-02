import {
  signOutIntentSchema,
  signOutContextSchema,
  type SignOutContext,
  type SignOutIntent,
} from '@tender/contracts';
import { z } from 'zod';
export const pendingSignOutPrefix = 'tender.signout.pending.';
const stateSchema = z.object({
  version: z.literal(1),
  signedOut: z.boolean(),
  context: signOutContextSchema.nullable(),
  pending: z.array(signOutIntentSchema),
});
export type SignOutState = z.infer<typeof stateSchema>;
export const emptySignOutState = (): SignOutState => ({
  version: 1,
  signedOut: false,
  context: null,
  pending: [],
});
export interface SignOutStore {
  read(): Promise<SignOutState>;
  add(intent: SignOutIntent): Promise<void>;
  acknowledge(intent: SignOutIntent): Promise<void>;
  remember(context: SignOutContext): Promise<void>;
  signedIn(): Promise<void>;
  invalidateReset(userId: string, incomingSessionInvalidated: boolean): Promise<void>;
}
let connection: Promise<IDBDatabase> | undefined;
function database() {
  connection ||= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('tender-auth-lifecycle', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('state');
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close();
        connection = undefined;
      };
      resolve(request.result);
    };
    request.onerror = () => {
      connection = undefined;
      reject(request.error);
    };
    request.onblocked = () => {
      connection = undefined;
      reject(new Error('Local auth storage blocked'));
    };
  });
  return connection;
}
function emergencyIntents() {
  const intents: SignOutIntent[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith(pendingSignOutPrefix))
      intents.push(signOutIntentSchema.parse(JSON.parse(localStorage.getItem(key) ?? 'null')));
  }
  return intents;
}
export function hasEmergencySignOut() {
  return emergencyIntents().length > 0;
}
export function persistEmergencySignOut(intent: SignOutIntent) {
  localStorage.setItem(
    pendingSignOutPrefix + intent.operationId,
    JSON.stringify(signOutIntentSchema.parse(intent)),
  );
}
async function update(
  change: (state: SignOutState) => void,
  write = true,
  includeEmergency = true,
): Promise<SignOutState> {
  const db = await database();
  // Read fallback before opening the transaction: no asynchronous gaps in the atomic update.
  const emergency = includeEmergency ? emergencyIntents() : [];
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('state', write ? 'readwrite' : 'readonly');
    const store = transaction.objectStore('state');
    const request = store.get('current');
    let result: SignOutState;
    request.onsuccess = () => {
      try {
        result =
          request.result === undefined ? emptySignOutState() : stateSchema.parse(request.result);
        for (const intent of emergency)
          if (!result.pending.some((item) => item.operationId === intent.operationId))
            result.pending.push(intent);
        change(result);
        if (write) store.put(result, 'current');
      } catch (error) {
        transaction.abort();
        reject(error);
      }
    };
    request.onerror = () => reject(request.error);
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('Local auth transaction aborted'));
    transaction.onerror = () => reject(transaction.error);
    transaction.oncomplete = () => resolve(result);
  });
}
export const browserSignOutStore: SignOutStore = {
  read: () => update(() => {}, false),
  add: async (intent) => {
    await update(
      (state) => {
        if (!state.pending.some((item) => item.operationId === intent.operationId))
          state.pending.push(intent);
      },
      true,
      false,
    );
  },
  acknowledge: async (intent) => {
    await update((state) => {
      state.pending = state.pending.filter((item) => item.operationId !== intent.operationId);
      state.signedOut = true;
      if (state.context?.userId === intent.userId && state.context.sessionId === intent.sessionId)
        state.context = null;
    });
    localStorage.removeItem(pendingSignOutPrefix + intent.operationId);
  },
  remember: async (context) => {
    await update((state) => {
      state.context = context;
    });
  },
  invalidateReset: async (userId, incomingSessionInvalidated) => {
    await update((state) => {
      if (state.context?.userId === userId || incomingSessionInvalidated) {
        state.signedOut = true;
        state.context = null;
      }
      // Every pending operation and the existing signed-out latch survive recovery.
    });
  },
  signedIn: async () => {
    await update((state) => {
      state.signedOut = false;
    });
  },
};
