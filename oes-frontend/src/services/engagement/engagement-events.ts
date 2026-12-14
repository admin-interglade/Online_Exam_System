import { http } from '@/services/api/api-client';
import { STUDENT_ENGAGEMENT_ENDPOINTS } from '@/services/endpoints';
import { type ClientEvent, type ClientEventType } from '@/types/engagement';

/**
 * Client-side engagement events. Fire-and-forget: a failure is swallowed and nothing here ever
 * blocks or alters the screen that reports. Only the five client-reportable types exist in the
 * type system; email delivery, opens and clicks are recorded by the server.
 */

interface EngagementContext {
  campaignId: string | null;
  notificationId: string;
  at: number;
}

/** How long an opened message keeps being the reason for later material and practice events. */
export const CONTEXT_TTL_MS = 2 * 60 * 60 * 1000;
/** The server de-duplicates per student, type and subject within a minute; so does the client. */
export const DEDUPE_WINDOW_MS = 60_000;

let context: EngagementContext | null = null;
const recent = new Map<string, number>();
/** Messages already reported as displayed in this tab session: each is reported once. */
const displayed = new Set<string>();

/** Remembered in memory only (never stored): the message the student just opened. */
export function rememberEngagementContext(
  value: { campaignId: string | null; notificationId: string },
  now: number = Date.now(),
): void {
  context = { ...value, at: now };
}

export function clearEngagementContext(): void {
  context = null;
  recent.clear();
  displayed.clear();
}

function activeContext(now: number): EngagementContext | null {
  return context !== null && now - context.at <= CONTEXT_TTL_MS ? context : null;
}

const NEEDS_CONTEXT: ReadonlySet<ClientEventType> = new Set([
  'MATERIAL_VIEWED',
  'MATERIAL_DOWNLOADED',
  'PRACTICE_STARTED',
]);

function subjectOf(event: ClientEvent): string {
  return [
    event.eventType,
    event.notificationId ?? '',
    event.materialId ?? '',
    event.practiceTestId ?? '',
  ].join('|');
}

/**
 * The request body for an event, or null when it must not be sent: material and practice events
 * are reported only for a student who arrived through an engagement message (the server accepts
 * a reference only to a message the student received), and a repeat inside the window is dropped.
 */
export function buildEventBody(event: ClientEvent, now: number = Date.now()): ClientEvent | null {
  let body: ClientEvent = { ...event };
  if (NEEDS_CONTEXT.has(event.eventType)) {
    const current = activeContext(now);
    if (current === null) return null;
    body = {
      ...body,
      notificationId: current.notificationId,
      ...(current.campaignId ? { campaignId: current.campaignId } : {}),
    };
  }
  const key = subjectOf(body);
  const last = recent.get(key);
  if (last !== undefined && now - last < DEDUPE_WINDOW_MS) return null;
  recent.set(key, now);
  return body;
}

/** Reports one event in the background. Never throws and never returns a promise to wait for. */
export function reportEngagementEvent(event: ClientEvent): void {
  const body = buildEventBody(event);
  if (body === null) return;
  http.post<unknown>(STUDENT_ENGAGEMENT_ENDPOINTS.events, body).catch(() => {
    // Reporting is best effort: a failed report must not disturb the student.
  });
}

/** Reports that a message was shown to the student, once per message per tab session. */
export function reportNotificationDisplayed(
  notificationId: string,
  campaignId: string | null,
): void {
  if (displayed.has(notificationId)) return;
  displayed.add(notificationId);
  reportEngagementEvent({
    eventType: 'NOTIFICATION_DISPLAYED',
    notificationId,
    ...(campaignId ? { campaignId } : {}),
  });
}
