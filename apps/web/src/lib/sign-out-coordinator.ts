import {
  currentAccountSchema,
  signOutContextSchema,
  type CurrentAccount,
  type passwordChangeSchema,
  type SignOutContext,
} from '@tender/contracts';
import type { z } from 'zod';
import { browserSignOutStore, persistEmergencySignOut } from './sign-out-store';
import { announceSessionChange } from './session-lifecycle';
import { createSignOutCoordinator, SignOutBlocked } from './sign-out-machine';
export { SignOutBlocked } from './sign-out-machine';
export const signOutStateEvent = 'tender:sign-out-state';
async function post(path: string, body: unknown, signal?: AbortSignal, awaitSettlement = false) {
  return fetch(`/api/v1/auth/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
    signal: signal ?? (awaitSettlement ? null : AbortSignal.timeout(20000)),
  });
}
export const signOutCoordinator = createSignOutCoordinator({
  store: browserSignOutStore,
  exclusive: async (action) => {
    if (!navigator.locks) throw new SignOutBlocked('Cross-tab coordination unavailable');
    return navigator.locks.request('tender-auth-transition-v1', action);
  },
  send: async (intent) => {
    const response = await post('sign-out', intent);
    if (!response.ok) throw new Error('Logout unavailable');
    return response.json();
  },
  notify: () => window.dispatchEvent(new Event(signOutStateEvent)),
  emergency: persistEmergencySignOut,
  changed: announceSessionChange,
});
export async function loadCurrentAccount(
  activity: boolean,
  signal: AbortSignal,
): Promise<{ account: CurrentAccount; context: SignOutContext } | null> {
  return signOutCoordinator.access(() => readCurrentAccount(activity, signal));
}
async function readCurrentAccount(
  activity: boolean,
  signal: AbortSignal,
): Promise<{ account: CurrentAccount; context: SignOutContext } | null> {
  const response = activity
    ? await post('session-activity', {}, signal)
    : await fetch('/api/v1/auth/current-session', { cache: 'no-store', signal });
  if (response.status === 401) return null;
  if (!response.ok) throw new Error('Account unavailable');
  const account = currentAccountSchema.parse(await response.json());
  const setup = await post('sign-out-context', {}, signal);
  if (setup.status === 401) return null;
  if (!setup.ok) throw new Error('Logout setup unavailable');
  const context = signOutContextSchema.parse(await setup.json());
  if (context.userId !== account.user.id || context.sessionId !== account.session.id)
    throw new Error('Account changed during setup');
  await signOutCoordinator.remember(context);
  return { account, context };
}
export async function changeCurrentPassword(
  data: z.infer<typeof passwordChangeSchema>,
  context: SignOutContext,
  onSend: () => void,
) {
  return signOutCoordinator.changePassword(
    context,
    () => readCurrentAccount(false, AbortSignal.timeout(20000)),
    () => {
      onSend();
      return post('password-changes', data, undefined, true);
    },
  );
}
