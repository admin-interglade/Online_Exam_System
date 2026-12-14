import { addBreadcrumb as sentryAddBreadcrumb } from '@sentry/react';

import { safeRoute, sanitizeForTracking, tagValue } from './error-sanitizer';

/**
 * Safe breadcrumbs (backend docs/error-tracking-api.md decision 8): an operation name and a few
 * allow-listed fields (route template, method, status, duration, ids of the exam and attempt).
 * Never messages with user input, URLs with ids, bodies or answers.
 */
const ALLOWED_DATA = new Set([
  'route',
  'method',
  'statusCode',
  'durationMs',
  'errorCode',
  'examId',
  'attemptId',
  'level',
  'reason',
  'from',
  'to',
]);

type BreadcrumbLevel = 'debug' | 'info' | 'warning' | 'error';

export interface SafeBreadcrumb {
  category: string;
  message: string;
  level: BreadcrumbLevel;
  data?: Record<string, unknown>;
}

let active = false;

/** Turned on by `initErrorTracking` only when a DSN is configured. */
export function setBreadcrumbsActive(value: boolean): void {
  active = value;
}

export function breadcrumbsActive(): boolean {
  return active;
}

export function buildBreadcrumb(
  operation: string,
  level: BreadcrumbLevel = 'info',
  data: Record<string, unknown> = {},
): SafeBreadcrumb {
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (!ALLOWED_DATA.has(key)) continue;
    if (key === 'route' || key === 'from' || key === 'to') {
      if (typeof value === 'string') safe[key] = safeRoute(value);
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      safe[key] = value;
    } else {
      const text = tagValue(value, 80);
      if (text) safe[key] = text;
    }
  }
  return {
    category: operation.split('.')[0] ?? 'app',
    message: tagValue(operation, 80) ?? 'app',
    level,
    ...(Object.keys(safe).length > 0
      ? { data: sanitizeForTracking(safe) as Record<string, unknown> }
      : {}),
  };
}

/** Records a breadcrumb (no-op when error tracking is off). Never throws. */
export function recordBreadcrumb(
  operation: string,
  level: BreadcrumbLevel = 'info',
  data?: Record<string, unknown>,
): void {
  if (!active) return;
  try {
    sentryAddBreadcrumb(buildBreadcrumb(operation, level, data));
  } catch {
    // Breadcrumbs must never disturb the app.
  }
}

/** Route navigation breadcrumb. */
export function recordNavigation(from: string | null, to: string): void {
  recordBreadcrumb('navigation', 'info', { ...(from ? { from } : {}), to });
}

/** The ids and the milestones of the exam, named as in the contract. */
export const BREADCRUMB_OPERATIONS = {
  examOpened: 'exam.opened',
  instructionsLoaded: 'exam.instructions_loaded',
  paperLoaded: 'exam.paper_loaded',
  answerSaveRequested: 'exam.answer_save_requested',
  answerSaveCompleted: 'exam.answer_save_completed',
  answerSaveFailed: 'exam.answer_save_failed',
  networkDisconnected: 'network.disconnected',
  networkReconnected: 'network.reconnected',
  submitStarted: 'exam.submit_started',
  submitCompleted: 'exam.submit_completed',
  submitFailed: 'exam.submit_failed',
  fileUpload: 'file.upload',
  fileDownload: 'file.download',
} as const;
