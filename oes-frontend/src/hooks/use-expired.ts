import { useEffect, useState } from 'react';

/** The longest delay a timer accepts. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * True once `expiresAt` (an ISO instant) has passed. A short-lived signed URL is replaced by the
 * caller when this turns true; `null` or an unreadable date never expires.
 */
export function useExpired(expiresAt: string | null): boolean {
  const at = expiresAt === null ? Number.NaN : Date.parse(expiresAt);
  // The instant that was last seen to pass, so a new expiry starts out as "not expired".
  const [passed, setPassed] = useState<number | null>(null);

  useEffect(() => {
    if (Number.isNaN(at)) return undefined;
    const timer = window.setTimeout(
      () => {
        setPassed(at);
      },
      Math.min(Math.max(at - Date.now(), 0), MAX_TIMER_MS),
    );
    return () => {
      window.clearTimeout(timer);
    };
  }, [at]);

  return !Number.isNaN(at) && passed === at;
}
