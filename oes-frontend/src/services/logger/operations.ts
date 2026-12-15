/**
 * Names the business operation behind an API call, from its method and path, so every log line
 * and correlation scope uses the same vocabulary as the backend's `operation` field. Paths are
 * the ones relative to the API base URL (`/auth/login`), as the endpoint modules build them.
 */
export interface RequestDescription {
  /** e.g. `exam.start`; `api.request` when the call has no special meaning. */
  operation: string;
  /** The path with ids replaced by `:id` and no query string: safe to log and to search on. */
  route: string;
  /** The correlation scope this call belongs to, when it belongs to one. */
  scope: string | null;
  /** The exam id / attempt id found in the path. */
  examId?: string;
  attemptId?: string;
  /** Success is worth a log line (a milestone of the exam, sign-in or payment). */
  logSuccess: boolean;
  /** Every call gets its own id (an answer-sync batch), whatever scope is active. */
  fresh: boolean;
  /** Failures of this call matter even when they are 4xx. */
  critical: boolean;
  upload: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function looksLikeId(segment: string): boolean {
  return (
    UUID.test(segment) || /^\d+$/.test(segment) || (segment.length >= 16 && /\d/.test(segment))
  );
}

export function routeTemplate(url: string): string {
  const path = (url.split('?')[0] ?? url).split('#')[0] ?? url;
  return path
    .split('/')
    .map((segment) =>
      segment !== '' && looksLikeId(decodeURIComponent(segment)) ? ':id' : segment,
    )
    .join('/');
}

interface Rule {
  method: string | null;
  pattern: RegExp;
  operation: string;
  /** Scope name; `$1` is replaced by the first capture group of the pattern. */
  scope?: string;
  logSuccess?: boolean;
  fresh?: boolean;
  critical?: boolean;
}

const RULES: readonly Rule[] = [
  // Admin support lookups describe one student's activity: named so their payloads are never
  // reported with the failure (see error-tracking/capture.ts), and never a milestone log line.
  {
    method: 'GET',
    pattern: /^\/admin\/support\/students\/[^/]+\/attempts$/,
    operation: 'support.student_attempts',
  },
  {
    method: 'GET',
    pattern: /^\/admin\/support\/attempts\/[^/]+\/timeline$/,
    operation: 'support.attempt_timeline',
  },
  // Sign-in flow: one id from the first call to a successful sign-in or sign-out.
  {
    method: 'POST',
    pattern: /^\/auth\/login$/,
    operation: 'auth.login',
    scope: 'auth-flow',
    logSuccess: true,
    critical: true,
  },
  {
    method: 'POST',
    pattern: /^\/auth\/logout$/,
    operation: 'auth.logout',
    scope: 'auth-flow',
    logSuccess: true,
  },
  { method: 'GET', pattern: /^\/auth\/me$/, operation: 'auth.session' },
  { method: 'POST', pattern: /^\/auth\/refresh$/, operation: 'auth.refresh' },
  {
    method: 'POST',
    pattern: /^\/auth\/(forgot-password|reset-password|change-password)$/,
    operation: 'auth.password',
    scope: 'auth-flow',
    logSuccess: true,
    critical: true,
  },
  { method: null, pattern: /^\/auth\/.*$/, operation: 'auth.request', scope: 'auth-flow' },
  // Exam: one id from the start call to the submit of the attempt.
  {
    method: 'GET',
    pattern: /^\/student\/exams\/([^/]+)\/eligibility$/,
    operation: 'exam.eligibility',
    critical: true,
  },
  {
    method: 'GET',
    pattern: /^\/student\/exams\/([^/]+)\/instructions$/,
    operation: 'exam.instructions',
  },
  {
    method: 'POST',
    pattern: /^\/student\/exams\/([^/]+)\/consent$/,
    operation: 'exam.consent',
    logSuccess: true,
    critical: true,
  },
  {
    method: 'POST',
    pattern: /^\/student\/exams\/([^/]+)\/system-check$/,
    operation: 'exam.system_check',
    logSuccess: true,
    critical: true,
  },
  {
    method: 'POST',
    pattern: /^\/student\/exams\/([^/]+)\/start$/,
    operation: 'exam.start',
    scope: 'exam-start:$1',
    logSuccess: true,
    critical: true,
  },
  {
    method: 'GET',
    pattern: /^\/student\/exam-attempts\/([^/]+)\/questions$/,
    operation: 'exam.questions.load',
    scope: 'attempt:$1',
    critical: true,
  },
  {
    method: 'POST',
    pattern: /^\/student\/exam-attempts\/([^/]+)\/answers\/sync$/,
    operation: 'exam.answers.sync',
    fresh: true,
    critical: true,
  },
  {
    method: 'PUT',
    pattern: /^\/student\/exam-attempts\/([^/]+)\/answers\/[^/]+$/,
    operation: 'exam.answer.save',
    scope: 'attempt:$1',
    critical: true,
  },
  {
    method: 'POST',
    pattern: /^\/student\/exam-attempts\/([^/]+)\/proctor-events$/,
    operation: 'exam.proctor.event',
    scope: 'attempt:$1',
  },
  {
    method: 'POST',
    pattern: /^\/student\/exam-attempts\/([^/]+)\/resume$/,
    operation: 'exam.resume',
    scope: 'attempt:$1',
    logSuccess: true,
    critical: true,
  },
  {
    method: 'POST',
    pattern: /^\/student\/exam-attempts\/([^/]+)\/submit$/,
    operation: 'exam.submit',
    scope: 'attempt:$1',
    logSuccess: true,
    critical: true,
  },
  {
    method: 'GET',
    pattern: /^\/student\/exam-attempts\/([^/]+)\/submission-receipt$/,
    operation: 'exam.receipt',
    scope: 'attempt:$1',
  },
  {
    method: null,
    pattern: /^\/student\/exam-attempts\/([^/]+)(\/.*)?$/,
    operation: 'exam.attempt',
    scope: 'attempt:$1',
  },
  // Payments: one id from creating the order to verifying it.
  {
    method: 'POST',
    pattern: /^\/student\/registration-fee\/create-order$/,
    operation: 'payment.create_order',
    scope: 'payment',
    logSuccess: true,
    critical: true,
  },
  {
    method: 'POST',
    pattern: /^\/payments\/verify$/,
    operation: 'payment.verify',
    scope: 'payment',
    logSuccess: true,
    critical: true,
  },
  {
    method: null,
    pattern: /^\/student\/(registration-fee|payments)(\/.*)?$/,
    operation: 'payment.request',
    scope: 'payment',
  },
];

/** Starts the scope of a call when the call opens an operation. */
export function describeRequest(
  method: string | undefined,
  url: string | undefined,
): RequestDescription {
  const path = ((url ?? '').split('?')[0] ?? '').replace(/^https?:\/\/[^/]+/i, '');
  const verb = (method ?? 'GET').toUpperCase();
  const route = routeTemplate(path);
  for (const rule of RULES) {
    if (rule.method && rule.method !== verb) continue;
    const match = rule.pattern.exec(path);
    if (!match) continue;
    const id = match[1] ? decodeURIComponent(match[1]) : undefined;
    const isAttemptPath = path.startsWith('/student/exam-attempts/');
    return {
      operation: rule.operation,
      route,
      scope: rule.scope ? rule.scope.replace('$1', id ?? '') : null,
      ...(id && isAttemptPath ? { attemptId: id } : {}),
      ...(id && !isAttemptPath && path.startsWith('/student/exams/') ? { examId: id } : {}),
      logSuccess: rule.logSuccess ?? false,
      fresh: rule.fresh ?? false,
      critical: rule.critical ?? false,
      upload: false,
    };
  }
  return {
    operation: 'api.request',
    route,
    scope: null,
    logSuccess: false,
    fresh: false,
    critical: false,
    upload: false,
  };
}
