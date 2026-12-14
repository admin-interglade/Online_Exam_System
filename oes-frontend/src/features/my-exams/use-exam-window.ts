import { useEffect, useRef, useState } from 'react';

import { type WindowPhase, windowPhase } from './my-exams-model';

const TICK_MS = 1000;

export interface ExamWindowState {
  readonly phase: WindowPhase;
  /** Until the start (BEFORE) or the end (OPEN); null once the window has closed. */
  readonly remainingMs: number | null;
}

/**
 * The exam window on the server-aligned clock (device time + `offsetMs`), re-evaluated every
 * second. When the window opens or closes on screen, `onBoundary` asks for fresh data, so the
 * Start button always follows the backend's answer. The interval stops once the window has
 * closed and is cleared on unmount. Display only: `POST /start` decides.
 */
export function useExamWindow(
  startAt: string,
  endAt: string,
  offsetMs: number,
  onBoundary: () => void,
): ExamWindowState {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const serverNow = nowMs + offsetMs;
  const phase = windowPhase(startAt, endAt, serverNow);
  const previous = useRef(phase);
  const boundary = useRef(onBoundary);

  useEffect(() => {
    boundary.current = onBoundary;
  }, [onBoundary]);

  useEffect(() => {
    if (phase === 'CLOSED') return undefined;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, TICK_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [phase]);

  useEffect(() => {
    if (previous.current !== phase) {
      previous.current = phase;
      boundary.current();
    }
  }, [phase]);

  const target =
    phase === 'BEFORE' ? Date.parse(startAt) : phase === 'OPEN' ? Date.parse(endAt) : NaN;
  return {
    phase,
    remainingMs: Number.isNaN(target) ? null : Math.max(0, target - serverNow),
  };
}
