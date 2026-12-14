import { correlation, currentCorrelationId } from '@/services/logger/correlation-scope';
import { traces } from '@/services/observability';

import { safeRoute, tagValue } from './error-sanitizer';

/**
 * The safe context attached to every error (backend docs/error-tracking-api.md decision 5):
 * who (id and role only), where (route template), which operation (the OES-115 correlation id and
 * the OES-116 trace id) and, inside the exam runner, which exam and attempt. Never page state,
 * request/response bodies, answers or question content.
 */
export interface ErrorIdentity {
  userId?: string;
  role?: string;
}

export interface ExamErrorContext {
  examId?: string;
  attemptId?: string;
  examLevel?: string;
  examState?: string;
}

let identity: ErrorIdentity = {};
let exam: ExamErrorContext = {};

export function setErrorIdentity(next: ErrorIdentity): void {
  identity = next;
}

export function getErrorIdentity(): ErrorIdentity {
  return identity;
}

/** Called by the exam runner when an attempt starts; cleared when it ends. */
export function setExamErrorContext(next: ExamErrorContext): void {
  exam = next;
}

export function clearExamErrorContext(): void {
  exam = {};
}

export function getExamErrorContext(): ExamErrorContext {
  return exam;
}

export const RELEASE: string = import.meta.env.VITE_RELEASE?.trim() || 'web@dev';
export const ENVIRONMENT: string = import.meta.env.VITE_APP_ENV?.trim() || import.meta.env.MODE;

export interface BrowserInfo {
  browser: string;
  browserVersion: string;
  os: string;
  osVersion: string;
  device: 'mobile' | 'tablet' | 'desktop';
}

/** Browser, OS and device class from the user agent string (nothing else is read). */
export function parseBrowser(userAgent: string): BrowserInfo {
  const ua = userAgent;
  const pick = (pattern: RegExp): string => pattern.exec(ua)?.[1] ?? '';
  let browser = 'Unknown';
  let browserVersion = '';
  if (/Edg\//.test(ua)) {
    browser = 'Edge';
    browserVersion = pick(/Edg\/([\d.]+)/);
  } else if (/OPR\//.test(ua)) {
    browser = 'Opera';
    browserVersion = pick(/OPR\/([\d.]+)/);
  } else if (/Firefox\//.test(ua)) {
    browser = 'Firefox';
    browserVersion = pick(/Firefox\/([\d.]+)/);
  } else if (/Chrome\//.test(ua)) {
    browser = 'Chrome';
    browserVersion = pick(/Chrome\/([\d.]+)/);
  } else if (/Safari\//.test(ua)) {
    browser = 'Safari';
    browserVersion = pick(/Version\/([\d.]+)/);
  }
  let os = 'Unknown';
  let osVersion = '';
  if (/Windows NT/.test(ua)) {
    os = 'Windows';
    osVersion = pick(/Windows NT ([\d.]+)/);
  } else if (/Android/.test(ua)) {
    os = 'Android';
    osVersion = pick(/Android ([\d.]+)/);
  } else if (/iPhone|iPad|iPod/.test(ua)) {
    os = 'iOS';
    osVersion = pick(/OS ([\d_]+)/).replace(/_/g, '.');
  } else if (/Mac OS X/.test(ua)) {
    os = 'macOS';
    osVersion = pick(/Mac OS X ([\d_]+)/).replace(/_/g, '.');
  } else if (/Linux/.test(ua)) {
    os = 'Linux';
  }
  const device: BrowserInfo['device'] = /iPad|Tablet/.test(ua)
    ? 'tablet'
    : /Mobi|iPhone|Android/.test(ua)
      ? 'mobile'
      : 'desktop';
  return { browser, browserVersion, os, osVersion, device };
}

export interface ErrorContextSnapshot {
  tags: Record<string, string>;
  user: { id: string; role?: string } | null;
  contexts: Record<string, Record<string, string>>;
}

/** The ids and tags describing the current moment. `correlationId` overrides the ambient one. */
export function currentErrorContext(
  overrides: { correlationId?: string; requestId?: string; route?: string } = {},
): ErrorContextSnapshot {
  const tags: Record<string, string> = {
    service: 'oes-frontend',
    release: RELEASE,
    environment: ENVIRONMENT,
  };
  const set = (key: string, value: unknown) => {
    const text = tagValue(value, 120);
    if (text) tags[key] = text;
  };

  const route =
    overrides.route ??
    (typeof window !== 'undefined' ? safeRoute(window.location.pathname) : undefined);
  set('route', route);

  const correlationId =
    overrides.correlationId ?? correlation.lastKnown() ?? currentCorrelationId();
  set('correlation_id', correlationId);
  set('request_id', overrides.requestId);
  set('trace_id', traces.traceIdOf(correlationId));

  set('exam.id', exam.examId);
  set('exam.attempt_id', exam.attemptId);
  set('exam.level', exam.examLevel);
  set('exam.state', exam.examState);

  const contexts: Record<string, Record<string, string>> = {};
  if (typeof navigator !== 'undefined') {
    const info = parseBrowser(navigator.userAgent);
    contexts.browser = { name: info.browser, version: info.browserVersion };
    contexts.os = { name: info.os, version: info.osVersion };
    contexts.device = { family: info.device };
    set('device.type', info.device);
  }
  if (exam.examId || exam.attemptId) {
    contexts.exam = {
      ...(exam.examId ? { examId: exam.examId } : {}),
      ...(exam.attemptId ? { attemptId: exam.attemptId } : {}),
      ...(exam.examLevel ? { examLevel: exam.examLevel } : {}),
      ...(exam.examState ? { examState: exam.examState } : {}),
    };
  }

  const user = identity.userId
    ? { id: identity.userId, ...(identity.role ? { role: identity.role } : {}) }
    : null;
  if (identity.role) set('user.role', identity.role);
  return { tags, user, contexts };
}
