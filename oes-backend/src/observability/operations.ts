/**
 * Stable operation names for the API routes that matter most (docs/structured-logging-api.md,
 * section 5.5/5.6). The request logger adds `operation` to its "API request completed" line, so
 * a dashboard or alert filters on `operation: exam.submit` instead of on URLs, and an outcome
 * (statusCode) says whether it worked. Matching is on the HTTP method and the END of the route
 * template, so module prefixes can change without touching this table.
 *
 * Auth failures, exam events and payments also have richer service-level events (`logEvent`).
 */
const OPERATIONS: readonly (readonly [method: string, suffix: string, operation: string])[] = [
  // Authentication
  ['POST', '/auth/login', 'auth.login'],
  ['POST', '/auth/logout', 'auth.logout'],
  ['POST', '/auth/change-password', 'auth.password.change'],
  ['POST', '/auth/forgot-password', 'auth.password.forgot'],
  ['POST', '/auth/reset-password', 'auth.password.reset'],
  ['POST', '/auth/send-otp', 'auth.otp.send'],
  ['POST', '/auth/verify-otp', 'auth.otp.verify'],
  // Exam lifecycle
  ['GET', '/student/exams/:examId/eligibility', 'exam.eligibility.check'],
  ['GET', '/student/exams/:examId/instructions', 'exam.instructions.read'],
  ['POST', '/student/exams/:examId/system-check', 'exam.system-check.record'],
  ['POST', '/student/exams/:examId/consent', 'exam.consent.record'],
  ['POST', '/student/exams/:examId/start', 'exam.start'],
  ['GET', '/student/exam-attempts/:attemptId/questions', 'exam.paper.fetch'],
  ['GET', '/student/exam-attempts/:attemptId/status', 'exam.status.read'],
  ['POST', '/student/exam-attempts/:attemptId/navigate', 'exam.navigate'],
  ['PUT', '/student/exam-attempts/:attemptId/answers/:questionId', 'exam.answer.save'],
  ['POST', '/student/exam-attempts/:attemptId/answers/sync', 'exam.answers.sync'],
  ['PUT', '/student/exam-attempts/:attemptId/questions/:questionId/review', 'exam.question.review'],
  ['POST', '/student/exam-attempts/:attemptId/resume', 'exam.resume'],
  ['POST', '/student/exam-attempts/:attemptId/proctor-events', 'exam.proctor-event.receive'],
  ['POST', '/student/exam-attempts/:attemptId/submit', 'exam.submit'],
  ['GET', '/student/exam-attempts/:attemptId/submission-receipt', 'exam.receipt.read'],
  ['POST', '/proctor/exam-attempts/:attemptId/force-submit', 'exam.force-submit'],
  // Evaluation and results
  ['POST', '/admin/exams/:examId/results/publish', 'result.publish'],
  ['POST', '/admin/exams/:examId/re-evaluate', 'evaluation.re-evaluate'],
  ['POST', '/admin/exams/:examId/evaluation/retry-failed', 'evaluation.retry-failed'],
  ['GET', '/student/exam-attempts/:attemptId/result', 'result.read'],
  // Payments
  ['POST', '/payments/create-order', 'payment.order.create'],
  ['POST', '/payments/verify', 'payment.verify'],
  ['POST', '/webhooks/payments/:gateway', 'payment.webhook.receive'],
  ['POST', '/admin/payments/:paymentId/refund', 'payment.refund'],
  // Level 3
  ['POST', '/admin/exams/level-3/attendance/scan', 'level3.attendance.scan'],
  ['POST', '/admin/exams/level-3/results/publish', 'level3.result.publish'],
  // Logging itself
  ['PUT', '/admin/system/log-level', 'logging.level.change'],
];

const BY_METHOD = new Map<string, (readonly [string, string])[]>();
for (const [method, suffix, operation] of OPERATIONS) {
  const list = BY_METHOD.get(method) ?? [];
  list.push([suffix, operation]);
  BY_METHOD.set(method, list);
}

/** The operation name of a request, or `undefined` for routes that have none. */
export function operationOf(method: string, routeTemplate: string | undefined): string | undefined {
  if (!routeTemplate) return undefined;
  const list = BY_METHOD.get(method);
  if (!list) return undefined;
  for (const [suffix, operation] of list) {
    if (routeTemplate.endsWith(suffix)) return operation;
  }
  return undefined;
}
