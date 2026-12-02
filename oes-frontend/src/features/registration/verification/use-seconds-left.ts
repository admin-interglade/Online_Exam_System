import { useEffect, useState } from 'react';

const TICK_MS = 1000;

/**
 * Seconds remaining until `receivedAt + seconds * 1000`, updated every second. The server sends
 * relative durations, and `receivedAt` is when that response arrived, so a wrong device clock
 * does not shift the countdown. Display only: the server enforces every expiry and cooldown.
 */
export function useSecondsLeft(seconds: number | null, receivedAt: number): number | null {
  const [now, setNow] = useState(() => Date.now());
  const deadline = seconds === null ? null : receivedAt + seconds * 1000;

  useEffect(() => {
    if (deadline === null) return undefined;
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, TICK_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [deadline]);

  if (deadline === null) return null;
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}
