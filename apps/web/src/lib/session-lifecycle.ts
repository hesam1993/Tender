// Advisory lifecycle signals contain no credentials. Consumers always reauthorize with the server.
export type AccountIdentity = { userId: string; sessionId: string } | null;
let identity: AccountIdentity = null;
export const sessionInvalidatedEvent = 'tender:session-invalidated';
export const accountChangedEvent = 'tender:account-changed';
export const sessionChannel = 'tender:session-lifecycle';
export function setAccountIdentity(current: AccountIdentity) {
  if (identity?.userId === current?.userId && identity?.sessionId === current?.sessionId) return;
  const previous = identity;
  identity = current;
  window.dispatchEvent(new CustomEvent(accountChangedEvent, { detail: { previous, current } }));
}
export function announceSessionChange() {
  setAccountIdentity(null);
  window.dispatchEvent(new Event(sessionInvalidatedEvent));
  if ('BroadcastChannel' in window) {
    const channel = new BroadcastChannel(sessionChannel);
    channel.postMessage({ type: 'session-changed' });
    channel.close();
  }
}
