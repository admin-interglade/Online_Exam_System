import * as Sentry from '@sentry/node';
import { afterEach, describe, expect, it } from 'vitest';

import {
  ErrorTracker,
  getErrorTracker,
  scrubEvent,
  setErrorTracker,
} from '../../src/error-tracking/error-tracker.js';
import { installProcessErrorHandlers } from '../../src/error-tracking/process-handlers.js';
import {
  isProgrammingError,
  reportWorkerFailure,
} from '../../src/error-tracking/worker-error-handler.js';
import { runWithRequestContext } from '../../src/observability/request-context.js';
import { fakeSentry } from '../helpers/fake-sentry.js';

const silentLogger = { fatal: () => undefined } as never;

describe('error tracker', () => {
  afterEach(async () => {
    setErrorTracker(undefined);
    await Sentry.close(500);
  });

  it('is a no-op without a DSN: nothing is initialized or sent', () => {
    const tracker = new ErrorTracker({ environment: 'local', version: 'dev', service: 'api' });
    expect(tracker.enabled).toBe(false);
    expect(tracker.captureException(new Error('x'))).toBeUndefined();
    expect(() => tracker.addBreadcrumb('a', 'b')).not.toThrow();
  });

  it('survives a broken configuration instead of stopping the application', () => {
    const tracker = new ErrorTracker({
      dsn: 'not a dsn',
      environment: 'local',
      version: 'dev',
      service: 'api',
    });
    expect(() => tracker.captureException(new Error('x'))).not.toThrow();
  });

  it('sends an error with release, environment, level, priority and safe tags', async () => {
    const { tracker, events, drain } = fakeSentry();
    const eventId = tracker.captureException(new TypeError('boom'), {
      component: 'database',
      operation: 'exam.answer.save',
      route: '/api/v1/student/exam-attempts/:attemptId/answers/:questionId',
      method: 'PUT',
      statusCode: 500,
      errorCode: 'ANSWER_SAVE_FAILED',
    });
    await drain();
    expect(eventId).toBeTruthy();
    expect(events).toHaveLength(1);
    const event = events[0];
    expect(event?.release).toBe('api@2026.10.30.1');
    expect(event?.environment).toBe('test');
    expect(event?.level).toBe('error');
    expect(event?.tags).toMatchObject({
      priority: 'P1',
      operation: 'exam.answer.save',
      component: 'database',
      'http.method': 'PUT',
      'http.status_code': '500',
      'error.code': 'ANSWER_SAVE_FAILED',
      'error.type': 'TypeError',
    });
    expect(event?.fingerprint).toEqual([
      'TypeError',
      'ANSWER_SAVE_FAILED',
      'exam.answer.save',
      'database',
    ]);
  });

  it('carries the correlation id, request id, user id and role, and nothing personal', async () => {
    const { tracker, events, drain } = fakeSentry();
    runWithRequestContext(
      {
        correlationId: 'cor_abc12345',
        requestId: 'req_def67890',
        ip: '203.0.113.9',
        userAgent: 'secret-agent',
        principal: {
          userId: 'usr_1',
          sessionId: 's',
          roles: ['STUDENT'],
          permissions: [],
          tenant: null,
          expiresAt: new Date(),
        },
        fields: { examId: 'exam_1', attemptId: 'att_1', operation: 'exam.submit' },
      },
      () => tracker.captureException(new Error('db down'), { component: 'database' }),
    );
    await drain();
    const event = events[0];
    expect(event?.tags).toMatchObject({
      correlation_id: 'cor_abc12345',
      request_id: 'req_def67890',
    });
    expect(event?.user).toEqual({ id: 'usr_1', role: 'STUDENT' });
    expect(event?.contexts?.exam).toMatchObject({ examId: 'exam_1', attemptId: 'att_1' });
    expect(JSON.stringify(event)).not.toMatch(/203\.0\.113\.9|secret-agent/);
  });

  it('scrubs secrets from messages and drops the request body, headers and cookies', async () => {
    const { tracker, events, drain } = fakeSentry();
    tracker.captureException(
      new Error('upstream said Bearer abcdefgh12345678 for card 4111111111111111'),
    );
    await drain();
    const text = JSON.stringify(events[0]);
    expect(text).not.toMatch(/abcdefgh12345678|4111111111111111/);
    const cleaned = scrubEvent({
      type: undefined,
      request: {
        method: 'POST',
        url: 'https://api.example.com/api/v1/auth/login?token=abc',
        headers: { cookie: 'sid=1', authorization: 'Bearer x' },
        data: { password: 'p' },
      },
      user: { id: 'u', email: 'a@b.c', ip_address: '1.1.1.1' },
      server_name: 'host-1',
    });
    expect(cleaned?.request).toEqual({
      method: 'POST',
      url: 'https://api.example.com/api/v1/auth/login',
    });
    expect(cleaned?.user).toEqual({ id: 'u' });
    expect(cleaned?.server_name).toBeUndefined();
  });

  it('drops an event that still carries a secret after sanitizing', () => {
    const jwt =
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk0';
    // A JWT on its own is masked by the text pass and the event goes out clean.
    const masked = scrubEvent({ type: undefined, extra: { note: jwt } });
    expect(masked).not.toBeNull();
    expect(JSON.stringify(masked)).not.toContain(jwt);
    // One glued to other text escapes the masking, so the last check drops the whole event.
    const glued = { type: undefined, tags: { weird: `x${jwt}` } };
    expect(scrubEvent(glued as never)).toBeNull();
  });

  it('reports one error once, however many layers catch it', async () => {
    const { tracker, events, drain } = fakeSentry();
    const error = new Error('shared');
    const first = tracker.captureException(error, { component: 'database' });
    const second = tracker.captureException(error, { component: 'database' });
    await drain();
    expect(events).toHaveLength(1);
    expect(second).toBe(first);
  });

  it('limits events per minute and per fingerprint', async () => {
    const perMinute = fakeSentry({ maxEventsPerMinute: 3, maxPerFingerprintPerMinute: 100 });
    for (let i = 0; i < 10; i += 1)
      perMinute.tracker.captureException(new Error(`e${i}`), { operation: `op${i}` });
    await perMinute.drain();
    expect(perMinute.events).toHaveLength(3);
    await Sentry.close(500);

    const perFingerprint = fakeSentry({ maxEventsPerMinute: 100, maxPerFingerprintPerMinute: 2 });
    for (let i = 0; i < 10; i += 1) {
      perFingerprint.tracker.captureException(new Error(`attempt ${1000 + i} failed`), {
        operation: 'exam.submit',
        errorCode: 'X',
      });
    }
    await perFingerprint.drain();
    expect(perFingerprint.events).toHaveLength(2);
  });

  it('keeps breadcrumbs per request, so two requests never see each other', async () => {
    const { tracker, events, drain } = fakeSentry();
    const context = (id: string) => ({
      correlationId: id,
      ip: 'x',
      userAgent: undefined,
      principal: null,
    });
    runWithRequestContext(context('cor_one11111'), () =>
      tracker.addBreadcrumb('exam', 'one opened'),
    );
    runWithRequestContext(context('cor_two22222'), () => {
      tracker.addBreadcrumb('exam', 'two opened');
      tracker.captureException(new Error('two failed'));
    });
    await drain();
    const messages = (events[0]?.breadcrumbs ?? []).map((crumb) => crumb.message);
    expect(messages).toContain('two opened');
    expect(messages).not.toContain('one opened');
  });

  it('sanitizes breadcrumb data', async () => {
    const { tracker, events, drain } = fakeSentry();
    runWithRequestContext(
      { correlationId: 'cor_crumb111', ip: 'x', userAgent: undefined, principal: null },
      () => {
        tracker.addBreadcrumb('exam', 'answer save failed', {
          operation: 'exam.answer.save',
          selectedOptionId: 'o3',
          token: 'abc',
        });
        tracker.captureException(new Error('x'));
      },
    );
    await drain();
    const crumb = events[0]?.breadcrumbs?.find((item) => item.message === 'answer save failed');
    expect(crumb?.data).toMatchObject({ operation: 'exam.answer.save' });
    expect(JSON.stringify(crumb)).not.toMatch(/o3|abc/);
  });

  it('never throws and never waits when the transport fails or hangs', () => {
    const failing = new ErrorTracker({
      dsn: 'https://publickey@sentry.invalid/1',
      environment: 'test',
      version: 'dev',
      service: 'api',
      transport: () => ({
        send: () => Promise.reject(new Error('network down')),
        flush: () => Promise.resolve(true),
      }),
    });
    const started = performance.now();
    for (let i = 0; i < 200; i += 1) {
      expect(() =>
        failing.captureException(new Error(`e${i}`), { operation: `op${i % 40}` }),
      ).not.toThrow();
    }
    // Capturing only queues the event: 200 reports take a few milliseconds, not network time.
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('uses the worker name in the release of a worker error', async () => {
    const { tracker, events, drain } = fakeSentry();
    tracker.captureException(new Error('eval failed'), {
      worker: 'evaluation-worker',
      component: 'worker',
    });
    await drain();
    expect(events[0]?.release).toBe('evaluation-worker@2026.10.30.1');
    expect(events[0]?.tags).toMatchObject({ worker: 'evaluation-worker' });
  });

  it('process handlers report a fatal error and flush', async () => {
    const { tracker, events, drain } = fakeSentry();
    setErrorTracker(tracker);
    const before = process.listeners('uncaughtException');
    installProcessErrorHandlers(silentLogger);
    const added = process.listeners('uncaughtException').filter((fn) => !before.includes(fn));
    const addedRejection = process.listeners('unhandledRejection');
    try {
      expect(added).toHaveLength(1);
      (added[0] as (error: Error) => void)(new Error('crash'));
      await drain();
      expect(events[0]?.level).toBe('fatal');
      expect(events[0]?.tags).toMatchObject({ priority: 'P0' });
    } finally {
      for (const fn of added) process.removeListener('uncaughtException', fn);
      for (const fn of process.listeners('unhandledRejection')) {
        if (!addedRejection.slice(0, -1).includes(fn))
          process.removeListener('unhandledRejection', fn);
      }
    }
  });
});

describe('worker failure reporting', () => {
  afterEach(async () => {
    setErrorTracker(undefined);
    await Sentry.close(500);
  });

  it('notes a retry as a breadcrumb only, and reports programming errors at once', async () => {
    const { tracker, events, drain } = fakeSentry();
    setErrorTracker(tracker);
    expect(
      reportWorkerFailure({
        worker: 'notifications-worker',
        stage: 'retry',
        error: new Error('smtp 421'),
        queue: 'notifications',
      }),
    ).toBeUndefined();
    expect(isProgrammingError(new TypeError('x'))).toBe(true);
    expect(
      reportWorkerFailure({
        worker: 'notifications-worker',
        stage: 'retry',
        error: new TypeError('undefined is not a function'),
        queue: 'notifications',
      }),
    ).toBeTruthy();
    await drain();
    expect(events).toHaveLength(1);
  });

  it('always reports a dead letter, with the queue, message and retry count', async () => {
    const { tracker, events, drain } = fakeSentry();
    setErrorTracker(tracker);
    runWithRequestContext(
      {
        correlationId: 'cor_dead11111',
        requestId: 'req_dead11111',
        ip: 'x',
        userAgent: undefined,
        principal: null,
        service: 'exam-evaluation-worker',
      },
      () =>
        reportWorkerFailure({
          worker: 'exam-evaluation-worker',
          stage: 'dead_letter',
          error: new Error('evaluation exploded'),
          queue: 'exam-evaluation',
          messageId: 'msg_1',
          retryCount: 4,
          code: 'HANDLER_ERROR',
        }),
    );
    await drain();
    const event = events[0];
    expect(event?.tags).toMatchObject({
      dead_letter: 'true',
      queue: 'exam-evaluation',
      worker: 'exam-evaluation-worker',
      priority: 'P1',
      correlation_id: 'cor_dead11111',
      stage: 'dead_letter',
    });
    expect(event?.contexts?.queue).toMatchObject({ messageId: 'msg_1', retryCount: 4 });
    expect(event?.release).toBe('exam-evaluation-worker@2026.10.30.1');
  });

  it('is a no-op and never throws when tracking is off', () => {
    expect(getErrorTracker().enabled).toBe(false);
    expect(() =>
      reportWorkerFailure({ worker: 'x', stage: 'dead_letter', error: new Error('x') }),
    ).not.toThrow();
  });
});
