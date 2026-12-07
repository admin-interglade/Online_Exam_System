import { useEffect, useRef, useState } from 'react';

const TICK_MS = 250;

interface Reading {
  readonly key: unknown;
  readonly value: number;
}

/**
 * Seconds left until a deadline that starts `seconds` from now, restarting whenever `restartKey`
 * changes (a new question, or a fresh reading of the server clock). The deadline is a wall-clock
 * time, so a throttled background tab catches up on the next tick instead of drifting. Until the
 * first tick after a restart the full `seconds` are returned, so a new question never shows (or
 * acts on) the previous question's zero. `onExpire` is called once per run, from the timer, when
 * the time reaches zero. The server's clock stays the authority; this drives the display and the
 * auto-advance only.
 */
export function useCountdown(seconds: number, restartKey: unknown, onExpire?: () => void): number {
  const [reading, setReading] = useState<Reading>({ key: restartKey, value: seconds });
  const expire = useRef(onExpire);

  useEffect(() => {
    expire.current = onExpire;
  });

  useEffect(() => {
    const endsAt = Date.now() + seconds * 1000;
    let expired = false;
    const timer = window.setInterval(() => {
      const value = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
      setReading({ key: restartKey, value });
      if (value === 0 && !expired) {
        expired = true;
        expire.current?.();
      }
    }, TICK_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [restartKey, seconds]);

  return Object.is(reading.key, restartKey) ? reading.value : seconds;
}
