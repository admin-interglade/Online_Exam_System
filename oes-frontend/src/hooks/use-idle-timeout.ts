import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';

import { openSessionChannel, type SessionChannel } from '@/services/auth/session-channel';
import { type SessionPolicy } from '@/types/auth';
import { idlePhase, keepAliveIntervalMs } from '@/utils/idle-timer';

/** User input that counts as activity. Passive listeners; never prevents anything. */
const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'];
/** Activity is recorded at most this often, and shared with other tabs at most this often. */
const RECORD_THROTTLE_MS = 1_000;
const SHARE_THROTTLE_MS = 10_000;
const TICK_MS = 1_000;

export interface IdleTimeoutHandlers {
  /**
   * Confirms the session with the server (and records activity there). `true`: still valid;
   * `false`: the server has ended it. May reject on a network failure.
   */
  keepAlive: () => Promise<boolean>;
  /** The session must end: `idle` after the timeout, `expired` when the server ended it. */
  onTimeout: (reason: 'idle' | 'expired') => void;
}

export interface IdleTimeoutState {
  /** The warning is showing. */
  warning: boolean;
  remainingMs: number;
  /**
   * "Stay signed in": confirms with the server before resetting the timer. Rejects when the
   * server could not be reached (the warning stays open).
   */
  continueSession: () => Promise<void>;
  continuing: boolean;
}

/**
 * Inactivity timeout for administrative sessions (Portal, School and Organization Admin).
 *
 * - Runs only when the backend says so (`policy.idleTimeoutEnforced`); it is false for students
 *   and while an exam is in progress, whose sessions follow the exam's own lifecycle.
 * - Keyboard, pointer, scroll and navigation count as activity, shared across this browser's
 *   tabs, and reported to the server periodically so it never times out an active user.
 * - Before the timeout a warning shows; only an explicit "Stay signed in", confirmed by the
 *   server, continues the session.
 * - The browser timer is a courtesy: the server enforces the idle timeout on every request
 *   and refresh, whatever happens here (background tabs, sleeping laptops, edited scripts).
 */
export function useIdleTimeout(
  policy: SessionPolicy | null,
  handlers: IdleTimeoutHandlers,
): IdleTimeoutState {
  const enabled = policy?.idleTimeoutEnforced === true;
  const idleTimeoutSeconds = policy?.idleTimeoutSeconds ?? 0;
  const idleWarningSeconds = policy?.idleWarningSeconds ?? 0;
  const location = useLocation();

  const [warning, setWarning] = useState(false);
  const [remainingMs, setRemainingMs] = useState(0);
  const [continuing, setContinuing] = useState(false);

  // Set when the timer starts (effect below); 0 until then.
  const lastActivity = useRef(0);
  const lastShared = useRef(0);
  const lastServerContact = useRef(0);
  const warningRef = useRef(false);
  const ended = useRef(false);
  const channel = useRef<SessionChannel | null>(null);
  const handlersRef = useRef(handlers);
  useEffect(() => {
    handlersRef.current = handlers;
  }, [handlers]);

  const setWarningState = useCallback((value: boolean) => {
    warningRef.current = value;
    setWarning(value);
  }, []);

  const end = useCallback((reason: 'idle' | 'expired') => {
    if (ended.current) return;
    ended.current = true;
    handlersRef.current.onTimeout(reason);
  }, []);

  /** Tells the server the user is here, at most once per keep-alive interval. */
  const keepAliveIfDue = useCallback(
    (now: number) => {
      if (now - lastServerContact.current < keepAliveIntervalMs(idleTimeoutSeconds)) return;
      lastServerContact.current = now;
      handlersRef.current
        .keepAlive()
        .then((valid) => {
          if (!valid) end('expired');
        })
        .catch(() => {
          // Offline for now: the next activity tries again; the server decides in the end.
          lastServerContact.current = 0;
        });
    },
    [end, idleTimeoutSeconds],
  );

  const recordActivity = useCallback(
    (at: number, share: boolean) => {
      // During the warning only "Stay signed in" continues; stray input does not.
      if (warningRef.current || ended.current) return;
      if (at - lastActivity.current < RECORD_THROTTLE_MS) return;
      lastActivity.current = at;
      keepAliveIfDue(at);
      if (share && at - lastShared.current >= SHARE_THROTTLE_MS) {
        lastShared.current = at;
        channel.current?.post({ type: 'activity', at });
      }
    },
    [keepAliveIfDue],
  );

  const evaluate = useCallback(() => {
    if (ended.current) return;
    const state = idlePhase(Date.now(), lastActivity.current, {
      idleTimeoutSeconds,
      idleWarningSeconds,
    });
    if (state.phase === 'timed-out') {
      setWarningState(false);
      end('idle');
      return;
    }
    if (state.phase === 'warning') {
      if (!warningRef.current) setWarningState(true);
      setRemainingMs(state.remainingMs);
    } else if (warningRef.current) {
      setWarningState(false);
    }
  }, [end, idleTimeoutSeconds, idleWarningSeconds, setWarningState]);

  // Start (or restart, when the policy changes) the timer.
  useEffect(() => {
    if (!enabled) return undefined;
    ended.current = false;
    warningRef.current = false;
    lastActivity.current = Date.now();
    lastServerContact.current = Date.now();

    channel.current = openSessionChannel((message) => {
      if (message.type !== 'activity' || message.at <= lastActivity.current) return;
      // Activity in another tab of this browser: same session, so the timer restarts here too.
      lastActivity.current = Math.min(message.at, Date.now());
      if (warningRef.current) setWarningState(false);
    });
    const onActivity = () => {
      recordActivity(Date.now(), true);
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') evaluate();
    };
    for (const name of ACTIVITY_EVENTS) {
      window.addEventListener(name, onActivity, { passive: true, capture: true });
    }
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(evaluate, TICK_MS);
    return () => {
      window.clearInterval(timer);
      for (const name of ACTIVITY_EVENTS) {
        window.removeEventListener(name, onActivity, { capture: true });
      }
      document.removeEventListener('visibilitychange', onVisible);
      channel.current?.close();
      channel.current = null;
      setWarningState(false);
    };
  }, [enabled, evaluate, recordActivity, setWarningState]);

  // Navigating inside the app is activity.
  useEffect(() => {
    if (enabled) recordActivity(Date.now(), true);
  }, [enabled, location.pathname, recordActivity]);

  const continueSession = useCallback(async () => {
    if (ended.current) return;
    setContinuing(true);
    try {
      const valid = await handlersRef.current.keepAlive();
      if (!valid) {
        end('expired');
        return;
      }
      const now = Date.now();
      lastServerContact.current = now;
      warningRef.current = false;
      lastActivity.current = now;
      lastShared.current = now;
      channel.current?.post({ type: 'activity', at: now });
      setWarningState(false);
    } finally {
      // On a network failure the warning stays (the caller shows the error); the user can try
      // again until time runs out.
      setContinuing(false);
    }
  }, [end, setWarningState]);

  return { warning: enabled && warning, remainingMs, continueSession, continuing };
}
