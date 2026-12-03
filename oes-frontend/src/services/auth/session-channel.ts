/**
 * Cross-tab session messages (same browser, same origin). Tabs share the HttpOnly cookies, so
 * when one tab signs out, the others must drop their user data from the screen too; and an
 * administrator active in one tab must not be timed out by another.
 *
 * Messages carry no personal data and no secrets: only what happened and when.
 */
export type SessionBroadcast =
  | { type: 'signed-out' }
  | { type: 'signed-in' }
  /** User activity (epoch ms) for the admin idle timer. */
  | { type: 'activity'; at: number };

const CHANNEL_NAME = 'oes.session';

export interface SessionChannel {
  post(message: SessionBroadcast): void;
  close(): void;
}

function isBroadcast(value: unknown): value is SessionBroadcast {
  if (typeof value !== 'object' || value === null) return false;
  const { type, at } = value as { type?: unknown; at?: unknown };
  if (type === 'signed-out' || type === 'signed-in') return true;
  return type === 'activity' && typeof at === 'number' && Number.isFinite(at);
}

/** Opens the channel; a no-op where BroadcastChannel is unavailable. */
export function openSessionChannel(
  onMessage: (message: SessionBroadcast) => void = () => undefined,
): SessionChannel {
  if (typeof BroadcastChannel === 'undefined') {
    return { post: () => undefined, close: () => undefined };
  }
  const channel = new BroadcastChannel(CHANNEL_NAME);
  channel.onmessage = (event: MessageEvent<unknown>) => {
    if (isBroadcast(event.data)) onMessage(event.data);
  };
  return {
    post: (message) => {
      channel.postMessage(message);
    },
    close: () => {
      channel.close();
    },
  };
}

/** Sends one message without listening (e.g. after signing out). */
export function broadcastSession(message: SessionBroadcast): void {
  const channel = openSessionChannel();
  channel.post(message);
  channel.close();
}
