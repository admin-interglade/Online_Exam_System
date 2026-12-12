import { useEffect, useRef } from 'react';

import { type ProctorEventInput, type ProctorEventType } from '@/types/exam-runner';

interface ProctoringOptions {
  /** Report events (proctoring is on, or fullscreen is required). */
  enabled: boolean;
  /** The attempt is still running. */
  running: boolean;
  /** Fire and forget: a failure must never disturb the student. */
  post: (event: ProctorEventInput) => Promise<unknown>;
  /** Current fullscreen state; a drop from true to false is reported as an exit. */
  fullscreenActive: boolean;
  fullscreenRequired: boolean;
}

const THROTTLE_MS = 2_000;

/**
 * Reports what the browser shows about the student's focus: fullscreen exit, tab switch, window
 * blur and copy/cut/paste attempts. The server only records them (it never ends the exam for
 * them). Copying is blocked inside the exam as well.
 */
export function useProctoring({
  enabled,
  running,
  post,
  fullscreenActive,
  fullscreenRequired,
}: ProctoringOptions): void {
  const lastSent = useRef(new Map<ProctorEventType, number>());
  const postRef = useRef(post);
  const previousFullscreen = useRef(fullscreenActive);

  useEffect(() => {
    postRef.current = post;
  }, [post]);

  useEffect(() => {
    if (!enabled || !running) return;
    const report = (eventType: ProctorEventType, metadata?: ProctorEventInput['metadata']) => {
      const now = Date.now();
      const last = lastSent.current.get(eventType) ?? 0;
      if (now - last < THROTTLE_MS) return;
      lastSent.current.set(eventType, now);
      void postRef
        .current({ eventType, occurredAt: new Date(now).toISOString(), metadata })
        .catch(() => undefined);
    };
    let hiddenAt = 0;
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
      report('COPY_PASTE', { action: event.type });
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    document.addEventListener('copy', onClipboard);
    document.addEventListener('cut', onClipboard);
    document.addEventListener('paste', onClipboard);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('copy', onClipboard);
      document.removeEventListener('cut', onClipboard);
      document.removeEventListener('paste', onClipboard);
    };
  }, [enabled, running]);

  useEffect(() => {
    const was = previousFullscreen.current;
    previousFullscreen.current = fullscreenActive;
    if (!enabled || !running || !fullscreenRequired) return;
    if (was && !fullscreenActive) {
      void postRef
        .current({
          eventType: 'FULLSCREEN_EXIT',
          occurredAt: new Date().toISOString(),
        })
        .catch(() => undefined);
    }
  }, [enabled, running, fullscreenActive, fullscreenRequired]);
}
