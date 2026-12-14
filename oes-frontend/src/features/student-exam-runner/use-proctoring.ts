import { useCallback, useEffect, useRef, useState } from 'react';

import { isApiError } from '@/services/api/api-error';
import { logger } from '@/services/logger';
import {
  type DeviceInfo,
  type ProctorBatchResult,
  type ProctorEventInput,
  type ProctorEventType,
  type ProctoringStanding,
} from '@/types/exam-runner';

import {
  detectReload,
  deviceInfo,
  displaysExtended,
  isWarned,
  newEventId,
  onDisplayChange,
  shortcutOf,
} from './proctor-monitor';
import { type FailureAction, ProctorOutbox } from './proctor-outbox';
import { isNetworkFailure } from './runner-model';

interface ProctoringOptions {
  attemptId: string;
  /** Report events (proctoring is on, or fullscreen is required). */
  enabled: boolean;
  /** The attempt is still running. */
  running: boolean;
  /**
   * This window may send (false once another window took the exam over). Waiting events are still
   * sent after the attempt ended: the server keeps them for review.
   */
  sending?: boolean;
  /** Sends a batch of events with the device details. */
  send: (events: ProctorEventInput[], device: DeviceInfo) => Promise<ProctorBatchResult>;
  /** Where the student is now: the question and section on screen. */
  context?: () => { questionId?: string; sectionId?: string };
  /** Takes a webcam snapshot for a violation; returns its id, or null when none is taken. */
  capture?: (eventType: ProctorEventType) => string | null;
  /** Current fullscreen state; a drop from true to false is reported as an exit. */
  fullscreenActive: boolean;
  fullscreenRequired: boolean;
  /** The policy and count the attempt was loaded with (null from an older backend). */
  policy: ProctoringStanding | null;
}

/** The warning on screen: what happened and, once the server answered, its count. */
export interface ProctorWarning {
  id: string;
  eventType: ProctorEventType;
  detail?: string;
  violation: boolean;
  /** The server's violation count including this event; null until it answers. */
  count: number | null;
  policy: ProctoringStanding | null;
}

/** What the page treats as a violation until the server's answer says otherwise. */
const LIKELY_VIOLATIONS: readonly ProctorEventType[] = [
  'CAMERA_DENIED',
  'CAMERA_LOST',
  'TAB_SWITCH',
  'FULLSCREEN_EXIT',
  'COPY_PASTE',
  'RIGHT_CLICK',
  'KEYBOARD_SHORTCUT',
];

const THROTTLE_MS = 2_000;
const RESIZE_DEBOUNCE_MS = 1_000;
/** A resize this soon after entering or leaving fullscreen is that change, not the student's. */
const FULLSCREEN_SETTLE_MS = 1_500;
const RESIZE_MIN_PX = 100;
const RETRY_MS = 10_000;
/** Review signals wait this long so they go together; a warned event goes at once. */
const BATCH_DELAY_MS = 3_000;

/**
 * Offline, timed out, a server error or rate limit: keep the batch. Another window holding the
 * exam: keep it too, that window sends it. Anything else (the attempt has ended for good, a
 * refused body) will never be taken: let it go.
 */
function failureAction(error: unknown): FailureAction {
  const action = classifyFailure(error);
  if (action === 'discard') {
    // The student is never disturbed, but support can see the gap (structured logging contract).
    logger.warn('Proctor event could not be sent', {
      operation: 'proctoring.event_failed',
      error,
    });
  }
  return action;
}

function classifyFailure(error: unknown): FailureAction {
  if (isNetworkFailure(error)) return 'retry';
  if (!isApiError(error)) return 'discard';
  if (error.code === 'SESSION_REPLACED' || error.code === 'SESSION_ACTIVE_ELSEWHERE')
    return 'retry';
  return error.status !== undefined && (error.status >= 500 || error.status === 429)
    ? 'retry'
    : 'discard';
}

/**
 * Reports what the browser shows about the student's activity: tab switch, window blur,
 * fullscreen exit, copy/cut/paste, right-click, keyboard shortcuts, resizing, a reload and a
 * second display (where the browser says), with the question and section on screen and the
 * snapshot a violation took. Each event gets an id and waits in a stored outbox until the server
 * has it, so a retry, an offline spell or a reload never loses or doubles it (docs/proctoring-
 * events-api.md). Events go in batches; a warned one goes at once. The server counts the
 * violations and applies the policy; the page shows a warning with the server's count.
 */
export function useProctoring({
  attemptId,
  enabled,
  running,
  sending = true,
  send,
  context,
  capture,
  fullscreenActive,
  fullscreenRequired,
  policy,
}: ProctoringOptions): {
  warning: ProctorWarning | null;
  dismiss: () => void;
  /** Reports an event from elsewhere on the page (the webcam monitor) through the same buffer. */
  report: (eventType: ProctorEventType, metadata?: ProctorEventInput['metadata']) => void;
} {
  const lastSent = useRef(new Map<string, number>());
  const sendRef = useRef(send);
  const contextRef = useRef(context);
  const captureRef = useRef(capture);
  const policyRef = useRef(policy);
  const previousFullscreen = useRef(fullscreenActive);
  const sendingRef = useRef(sending);
  const [outbox] = useState(() => new ProctorOutbox(attemptId));
  const [warning, setWarning] = useState<ProctorWarning | null>(null);
  const flushTimer = useRef<{ timer: ReturnType<typeof setTimeout>; at: number } | null>(null);

  useEffect(() => {
    sendRef.current = send;
    contextRef.current = context;
    captureRef.current = capture;
    sendingRef.current = sending;
  }, [send, context, capture, sending]);

  const flush = useCallback(() => {
    if (flushTimer.current) clearTimeout(flushTimer.current.timer);
    flushTimer.current = null;
    if (!sendingRef.current) return;
    void outbox.flush(
      (events) => sendRef.current(events, deviceInfo()),
      failureAction,
      (result) => {
        const standing = result.standing;
        policyRef.current = standing;
        setWarning((current) => {
          const mine = current && result.results.find((item) => item.eventId === current.id);
          return current && mine
            ? {
                ...current,
                violation: mine.violation,
                count: mine.violation ? standing.violationCount : null,
                policy: standing,
              }
            : current;
        });
      },
    );
  }, [outbox]);

  /** Sends within `delayMs` (sooner when a flush is already due sooner). */
  const scheduleFlush = useCallback(
    (delayMs: number) => {
      const at = Date.now() + delayMs;
      if (flushTimer.current && flushTimer.current.at <= at) return;
      if (flushTimer.current) clearTimeout(flushTimer.current.timer);
      flushTimer.current = { timer: setTimeout(flush, delayMs), at };
    },
    [flush],
  );

  const report = useCallback(
    (
      eventType: ProctorEventType,
      options: {
        metadata?: ProctorEventInput['metadata'];
        detail?: string;
        eventId?: string;
      } = {},
    ) => {
      const now = Date.now();
      const throttleKey = `${eventType}:${options.detail ?? ''}`;
      if (now - (lastSent.current.get(throttleKey) ?? 0) < THROTTLE_MS) return;
      lastSent.current.set(throttleKey, now);
      const eventId = options.eventId ?? newEventId();
      const where = contextRef.current?.() ?? {};
      // A violation takes a snapshot; the event names it so the reviewer sees them together.
      const snapshotRef = LIKELY_VIOLATIONS.includes(eventType)
        ? captureRef.current?.(eventType)
        : null;
      if (isWarned(eventType)) {
        setWarning({
          id: eventId,
          eventType,
          ...(options.detail ? { detail: options.detail } : {}),
          violation: LIKELY_VIOLATIONS.includes(eventType),
          count: null,
          policy: policyRef.current,
        });
      }
      outbox.add({
        eventType,
        eventId,
        occurredAt: new Date(now).toISOString(),
        ...(options.metadata ? { metadata: options.metadata } : {}),
        ...(where.questionId ? { questionId: where.questionId } : {}),
        ...(where.sectionId ? { sectionId: where.sectionId } : {}),
        ...(snapshotRef ? { snapshotRef } : {}),
      });
      scheduleFlush(isWarned(eventType) ? 0 : BATCH_DELAY_MS);
    },
    [outbox, scheduleFlush],
  );

  // Events left from an earlier page load (a reload, a crash, offline) go first. Waiting events
  // are retried every few seconds and when the browser is back online, also after the attempt
  // ended (the server keeps late events for review).
  useEffect(() => {
    if (!sending) return;
    flush();
    const retry = setInterval(() => {
      if (outbox.size > 0) flush();
    }, RETRY_MS);
    window.addEventListener('online', flush);
    return () => {
      clearInterval(retry);
      window.removeEventListener('online', flush);
    };
  }, [flush, outbox, sending]);

  // The exam ended on this page: send what waits now rather than at the next retry.
  useEffect(() => {
    if (!running) flush();
  }, [flush, running]);

  useEffect(
    () => () => {
      if (flushTimer.current) clearTimeout(flushTimer.current.timer);
    },
    [],
  );

  useEffect(() => {
    if (!enabled || !running) return;
    let hiddenAt = 0;
    let fullscreenChangedAt = 0;
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    let size = { width: window.innerWidth, height: window.innerHeight };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        report('TAB_SWITCH');
      }
    };
    const onBlur = () => {
      // Switching tabs also blurs the window: that is already reported as a tab switch.
      if (document.visibilityState === 'hidden' || Date.now() - hiddenAt < 500) return;
      report('WINDOW_BLUR');
    };
    const onClipboard = (event: Event) => {
      event.preventDefault();
      report('COPY_PASTE', { metadata: { action: event.type }, detail: event.type });
    };
    const onContextMenu = (event: Event) => {
      event.preventDefault();
      report('RIGHT_CLICK');
    };
    const onKey = (event: KeyboardEvent) => {
      const found = shortcutOf(event);
      if (!found) return;
      if (found.block) event.preventDefault();
      report('KEYBOARD_SHORTCUT', {
        metadata: { shortcut: found.shortcut },
        detail: found.shortcut,
      });
    };
    // Windows delivers PrintScreen on key up only.
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'PrintScreen' || event.code === 'PrintScreen') onKey(event);
    };
    const onFullscreenChange = () => {
      fullscreenChangedAt = Date.now();
    };
    const onResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        const next = { width: window.innerWidth, height: window.innerHeight };
        const moved =
          Math.abs(next.width - size.width) >= RESIZE_MIN_PX ||
          Math.abs(next.height - size.height) >= RESIZE_MIN_PX;
        const byFullscreen = Date.now() - fullscreenChangedAt < FULLSCREEN_SETTLE_MS;
        size = next;
        if (!moved || byFullscreen) return;
        report('WINDOW_RESIZE', {
          metadata: {
            width: Math.round(next.width),
            height: Math.round(next.height),
            screenWidth: Math.round(window.screen.width),
            screenHeight: Math.round(window.screen.height),
          },
        });
      }, RESIZE_DEBOUNCE_MS);
    };
    let extended = displaysExtended();
    const onDisplays = () => {
      const now = displaysExtended();
      if (now === true && extended !== true) {
        report('MULTIPLE_DISPLAYS', { metadata: { extended: true } });
      }
      extended = now;
    };

    const reload = detectReload(attemptId);
    if (reload) {
      report('PAGE_RELOAD', {
        metadata: { navigationType: reload.navigationType },
        eventId: reload.eventId,
      });
    }
    if (extended === true) report('MULTIPLE_DISPLAYS', { metadata: { extended: true } });

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    document.addEventListener('copy', onClipboard);
    document.addEventListener('cut', onClipboard);
    document.addEventListener('paste', onClipboard);
    document.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('keyup', onKeyUp, true);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    window.addEventListener('resize', onResize);
    const stopDisplays = onDisplayChange(onDisplays);
    return () => {
      clearTimeout(resizeTimer);
      stopDisplays();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('copy', onClipboard);
      document.removeEventListener('cut', onClipboard);
      document.removeEventListener('paste', onClipboard);
      document.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('keyup', onKeyUp, true);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      window.removeEventListener('resize', onResize);
    };
  }, [attemptId, enabled, report, running]);

  useEffect(() => {
    const was = previousFullscreen.current;
    previousFullscreen.current = fullscreenActive;
    if (!enabled || !running || !fullscreenRequired) return;
    if (was && !fullscreenActive) report('FULLSCREEN_EXIT');
  }, [enabled, running, fullscreenActive, fullscreenRequired, report]);

  const dismiss = useCallback(() => {
    setWarning(null);
  }, []);

  const reportExternal = useCallback(
    (eventType: ProctorEventType, metadata?: ProctorEventInput['metadata']) => {
      if (!running) return;
      report(eventType, metadata ? { metadata } : {});
    },
    [report, running],
  );

  return { warning: running ? warning : null, dismiss, report: reportExternal };
}
