import { describe, expect, it } from 'vitest';

import { describeRequest, routeTemplate } from './operations';

const ATTEMPT = '0a1b2c3d-1111-2222-3333-444455556666';
const EXAM = '9f8e7d6c-1111-2222-3333-444455556666';

describe('routeTemplate', () => {
  it('replaces ids and drops the query string', () => {
    expect(routeTemplate(`/student/exam-attempts/${ATTEMPT}/answers/${EXAM}?x=1&token=abc`)).toBe(
      '/student/exam-attempts/:id/answers/:id',
    );
    expect(routeTemplate('/auth/login')).toBe('/auth/login');
  });
});

describe('describeRequest', () => {
  it('names the exam milestones and scopes the attempt calls together', () => {
    const start = describeRequest('POST', `/student/exams/${EXAM}/start`);
    expect(start).toMatchObject({
      operation: 'exam.start',
      scope: `exam-start:${EXAM}`,
      logSuccess: true,
      examId: EXAM,
    });
    const submit = describeRequest('POST', `/student/exam-attempts/${ATTEMPT}/submit`);
    expect(submit).toMatchObject({
      operation: 'exam.submit',
      scope: `attempt:${ATTEMPT}`,
      attemptId: ATTEMPT,
    });
    const save = describeRequest('PUT', `/student/exam-attempts/${ATTEMPT}/answers/${EXAM}`);
    expect(save.scope).toBe(`attempt:${ATTEMPT}`);
  });

  it('gives each answer-sync batch its own id', () => {
    const sync = describeRequest('POST', `/student/exam-attempts/${ATTEMPT}/answers/sync`);
    expect(sync).toMatchObject({ operation: 'exam.answers.sync', fresh: true });
  });

  it('scopes sign-in and payments', () => {
    expect(describeRequest('POST', '/auth/login')).toMatchObject({
      operation: 'auth.login',
      scope: 'auth-flow',
    });
    expect(describeRequest('POST', '/student/registration-fee/create-order').scope).toBe('payment');
    expect(describeRequest('POST', '/payments/verify').operation).toBe('payment.verify');
  });

  it('leaves other calls unnamed', () => {
    expect(describeRequest('GET', '/admin/schools')).toMatchObject({
      operation: 'api.request',
      scope: null,
    });
  });
});

describe('support lookups', () => {
  const STUDENT = '0a1b2c3d-1111-2222-3333-444455556666';

  it('names the admin support calls and keeps ids out of the route', () => {
    const attempts = describeRequest('GET', `/admin/support/students/${STUDENT}/attempts`);
    expect(attempts).toMatchObject({
      operation: 'support.student_attempts',
      route: '/admin/support/students/:id/attempts',
      logSuccess: false,
    });
    const timeline = describeRequest(
      'GET',
      `/admin/support/attempts/${STUDENT}/timeline?page=2&eventType=LOGIN_FAILED`,
    );
    expect(timeline).toMatchObject({
      operation: 'support.attempt_timeline',
      route: '/admin/support/attempts/:id/timeline',
      logSuccess: false,
    });
    expect(timeline.scope).toBeNull();
  });
});
