import {
  type DeviceInfo,
  type KeyboardShortcut,
  type ProctorEventType,
  type ProctoringStanding,
} from '@/types/exam-runner';

/**
 * Browser activity monitoring rules (docs/exam-runner-api.md, "POST /proctor-events"). Only what
 * a browser lets a page see and stop: nothing here claims to block a system screenshot or the
 * developer tools opened from the browser menu.
 */

/** A fresh id for one event, reused on every retry so the server stores it once. */
export function newEventId(): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `pe-${random}`.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
}

type KeyInfo = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>;

/**
 * The shortcut a key press is, and whether the page can stop it. PrintScreen and the Mac
 * screenshot keys are reported only: the operating system takes the screenshot.
 */
export function shortcutOf(event: KeyInfo): { shortcut: KeyboardShortcut; block: boolean } | null {
  const key = event.key.toLowerCase();
  if (event.key === 'PrintScreen' || event.code === 'PrintScreen') {
    return { shortcut: 'PRINT_SCREEN', block: false };
  }
  if (event.key === 'F12') return { shortcut: 'DEVTOOLS', block: true };
  const command = event.ctrlKey || event.metaKey;
  if (!command) return null;
  // Option changes the typed character on a Mac, so the physical key is read from `code`.
  const letter = /^Key([A-Z])$/.exec(event.code)?.[1]?.toLowerCase() ?? key;
  if ((event.shiftKey || (event.metaKey && event.altKey)) && ['i', 'j', 'c'].includes(letter)) {
    return { shortcut: 'DEVTOOLS', block: true };
  }
  if (event.metaKey && event.shiftKey && ['Digit3', 'Digit4', 'Digit5'].includes(event.code)) {
    return { shortcut: 'PRINT_SCREEN', block: false };
  }
  if (event.shiftKey || event.altKey) return null;
  const plain: Record<string, KeyboardShortcut> = {
    c: 'COPY',
    x: 'CUT',
    v: 'PASTE',
    p: 'PRINT',
    s: 'SAVE',
    u: 'VIEW_SOURCE',
  };
  const shortcut = plain[letter];
  return shortcut ? { shortcut, block: true } : null;
}

/** How this page was loaded, as the Navigation Timing API says ('navigate' where it is missing). */
function navigationType(): 'reload' | 'back_forward' | 'navigate' {
  try {
    const entry: unknown = performance.getEntriesByType('navigation')[0];
    const type =
      typeof entry === 'object' && entry !== null && 'type' in entry ? entry.type : undefined;
    return type === 'reload' || type === 'back_forward' ? type : 'navigate';
  } catch {
    return 'navigate';
  }
}

const reloadChecks = new Map<string, { eventId: string; navigationType: string } | null>();

/**
 * Whether the exam page was loaded again in this tab (a reload, back/forward or the address
 * typed again) since the attempt was first opened here. Checked once per page load (the result
 * is kept, so a remount reports the same event id); null without session storage.
 */
export function detectReload(
  attemptId: string,
): { eventId: string; navigationType: string } | null {
  const known = reloadChecks.get(attemptId);
  if (known !== undefined) return known;
  let result: { eventId: string; navigationType: string } | null = null;
  try {
    const key = `oes.exam.opened.${attemptId}`;
    const seen = window.sessionStorage.getItem(key) !== null;
    window.sessionStorage.setItem(key, '1');
    if (seen) result = { eventId: newEventId(), navigationType: navigationType() };
  } catch {
    result = null;
  }
  reloadChecks.set(attemptId, result);
  return result;
}

/** For tests: forget which attempts were checked in this page load. */
export function resetReloadChecks(): void {
  reloadChecks.clear();
}

/**
 * Whether the device has more than one display: `screen.isExtended` (Window Management API,
 * Chromium browsers). Null where the browser does not say, which is never reported.
 */
export function displaysExtended(): boolean | null {
  const value = (window.screen as Screen & { isExtended?: unknown }).isExtended;
  return typeof value === 'boolean' ? value : null;
}

/** The screen's change event, where the browser has it (fires when a display is added). */
export function onDisplayChange(listener: () => void): () => void {
  const screen = window.screen as Screen & Partial<EventTarget>;
  if (typeof screen.addEventListener !== 'function') return () => undefined;
  screen.addEventListener('change', listener);
  return () => {
    screen.removeEventListener?.('change', listener);
  };
}

/**
 * What the page can read about the browser and device, sent with each batch of events. Every
 * field is optional (browsers differ) and bounded to what the server accepts. The user agent is
 * not read here: the server takes it from the request.
 */
export function deviceInfo(): DeviceInfo {
  const info: DeviceInfo = {};
  const nav = navigator as Navigator & {
    userAgentData?: { platform?: unknown };
    deviceMemory?: unknown;
    connection?: { effectiveType?: unknown };
  };
  const platform = nav.userAgentData?.platform;
  if (typeof platform === 'string' && platform !== '') info.platform = platform.slice(0, 60);
  if (navigator.language) info.language = navigator.language.slice(0, 35);
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (zone) info.timeZone = zone.slice(0, 60);
  } catch {
    // No time zone: left out.
  }
  const size = (width: number, height: number) =>
    width > 0 && height > 0 ? `${String(Math.round(width))}x${String(Math.round(height))}` : null;
  const screenSize = size(window.screen.width, window.screen.height);
  if (screenSize) info.screen = screenSize;
  const viewport = size(window.innerWidth, window.innerHeight);
  if (viewport) info.viewport = viewport;
  if (window.devicePixelRatio > 0 && window.devicePixelRatio <= 10) {
    info.pixelRatio = Math.round(window.devicePixelRatio * 100) / 100;
  }
  if (navigator.hardwareConcurrency > 0) info.cores = Math.min(1024, navigator.hardwareConcurrency);
  if (typeof nav.deviceMemory === 'number' && nav.deviceMemory > 0) {
    info.memoryGb = Math.min(1024, nav.deviceMemory);
  }
  info.touch = navigator.maxTouchPoints > 0;
  const connection = nav.connection?.effectiveType;
  if (typeof connection === 'string' && connection !== '')
    info.connection = connection.slice(0, 20);
  return info;
}

// --- what the student is told -----------------------------------------------------------------

/** The events the student is warned about. Focus, size and network changes are only recorded. */
const WARNED: readonly ProctorEventType[] = [
  'TAB_SWITCH',
  'FULLSCREEN_EXIT',
  'COPY_PASTE',
  'RIGHT_CLICK',
  'KEYBOARD_SHORTCUT',
  'MULTIPLE_DISPLAYS',
  'PAGE_RELOAD',
  'CAMERA_DENIED',
  'CAMERA_LOST',
  'AUDIO_ACTIVITY',
];

export const isWarned = (type: ProctorEventType): boolean => WARNED.includes(type);

const SHORTCUT_MESSAGES: Record<KeyboardShortcut, string> = {
  COPY: 'Copying is not allowed during the exam.',
  CUT: 'Cutting text is not allowed during the exam.',
  PASTE: 'Pasting is not allowed during the exam.',
  PRINT: 'Printing is not allowed during the exam.',
  SAVE: 'Saving the exam page is not allowed.',
  VIEW_SOURCE: 'Viewing the page source is not allowed during the exam.',
  DEVTOOLS: 'Developer tools are not allowed during the exam.',
  PRINT_SCREEN: 'A screenshot key was pressed. Screenshots are not allowed during the exam.',
};

/** What happened, in words (the warning never relies on its colour alone). */
export function warningMessage(type: ProctorEventType, detail?: string): string {
  switch (type) {
    case 'TAB_SWITCH':
      return 'You left the exam tab or window.';
    case 'FULLSCREEN_EXIT':
      return 'You left fullscreen.';
    case 'COPY_PASTE':
      return detail === 'paste'
        ? 'Pasting is not allowed during the exam.'
        : 'Copying and cutting are not allowed during the exam.';
    case 'RIGHT_CLICK':
      return 'Right-click is turned off during the exam.';
    case 'KEYBOARD_SHORTCUT':
      return detail && detail in SHORTCUT_MESSAGES
        ? SHORTCUT_MESSAGES[detail as KeyboardShortcut]
        : 'That keyboard shortcut is not allowed during the exam.';
    case 'MULTIPLE_DISPLAYS':
      return 'A second display was detected. Use a single display for the exam.';
    case 'PAGE_RELOAD':
      return 'The exam page was reloaded or opened again.';
    case 'CAMERA_DENIED':
      return 'The camera is off or blocked. Turn it on so your exam can be monitored.';
    case 'CAMERA_LOST':
      return 'The camera stopped working. Check that it is connected, then turn it on again.';
    case 'AUDIO_ACTIVITY':
      return 'Sustained talking or noise was detected. Please keep quiet during the exam.';
    default:
      return 'This activity was recorded.';
  }
}

/**
 * What the policy means for the student, from the server's count. Before the server answers (or
 * when offline) only the policy is described, never a count the page made up.
 */
export function consequenceMessage(
  violation: boolean,
  policy: ProctoringStanding | null,
  count: number | null,
): string {
  if (!violation || policy === null || !policy.policyEnabled) {
    return 'This has been recorded for review.';
  }
  const parts: string[] = [];
  // 0: the attempt's rules set no violation limit (they act on other measures).
  const limited = policy.maxViolations > 0;
  if (count !== null) {
    parts.push(
      limited
        ? `Violation ${String(count)} of ${String(policy.maxViolations)}.`
        : `Violation ${String(count)} recorded.`,
    );
  }
  if (!limited) {
    parts.push('Violations are recorded for review.');
  } else if (policy.action === 'FORCE_SUBMIT') {
    parts.push(
      count !== null && count >= policy.maxViolations
        ? 'The violation limit was reached.'
        : `At ${String(policy.maxViolations)} violations your exam is submitted automatically.`,
    );
  } else if (
    policy.action === 'FLAG_FOR_REVIEW' &&
    count !== null &&
    policy.flagAfter > 0 &&
    count >= policy.flagAfter
  ) {
    parts.push('Your attempt has been flagged for review.');
  } else {
    parts.push('Violations are recorded for review.');
  }
  return parts.join(' ');
}
