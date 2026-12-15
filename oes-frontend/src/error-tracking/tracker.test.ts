import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';
import { logger } from '@/services/logger';
import { correlation, startOperation } from '@/services/logger/correlation-scope';

import { recordBreadcrumb } from './breadcrumbs';
import { captureError, reportApiError, resetCaptureState } from './capture';
import { clearExamErrorContext, setErrorIdentity, setExamErrorContext } from './error-context';
import { closeErrorTracking, flushErrorTracking, initErrorTracking } from './init';
import { getDroppedCounts } from './runtime';
import { createFakeTransport, type FakeTransport, TEST_DSN } from './test-support';

let fake: FakeTransport;

async function sentEvents() {
  await flushErrorTracking(500);
  return fake.events();
}

function start(extra: Parameters<typeof initErrorTracking>[0] = {}) {
  fake = createFakeTransport();
  return initErrorTracking({ dsn: TEST_DSN, transport: fake.transport, ...extra });
}

beforeEach(() => {
  resetCaptureState();
  correlation.reset();
});

afterEach(async () => {
  await closeErrorTracking();
  setErrorIdentity({});
  clearExamErrorContext();
});

describe('initialisation', () => {
  it('is a no-op without a DSN and never reports in tests', () => {
    expect(initErrorTracking()).toBe(false);
    expect(captureError(new Error('x'))).toBeNull();
  });

  it('never throws when the tracker cannot start', () => {
    expect(() =>
      initErrorTracking({ dsn: 'not a dsn', transport: createFakeTransport().transport }),
    ).not.toThrow();
  });

  it('tags every event with release, environment and service', async () => {
    start();
    captureError(new Error('first'), { operation: 'exam.start' });
    const [event] = await sentEvents();
    expect(event?.release).toMatch(/^web@/);
    expect(event?.environment).toBeTruthy();
    expect(event?.tags?.service).toBe('oes-frontend');
  });
});

describe('context', () => {
  it('attaches correlation id, trace id, user id and role, exam ids and a route template', async () => {
    start();
    const id = startOperation('attempt:att-1');
    setErrorIdentity({ userId: 'usr_1', role: 'STUDENT' });
    setExamErrorContext({
      examId: 'exam-1',
      attemptId: 'att-1',
      examLevel: 'LEVEL_1',
      examState: 'IN_PROGRESS',
    });
    captureError(new Error('boom'), {
      operation: 'exam.answer.save',
      correlationId: id,
      component: 'exam-runner',
    });
    const [event] = await sentEvents();
    expect(event?.tags?.correlation_id).toBe(id);
    expect(event?.tags?.['exam.attempt_id']).toBe('att-1');
    expect(event?.tags?.['exam.level']).toBe('LEVEL_1');
    expect(event?.tags?.operation).toBe('exam.answer.save');
    expect(event?.tags?.priority).toBe('P1');
    expect(event?.user).toEqual({ id: 'usr_1', role: 'STUDENT' });
    expect(event?.contexts?.browser).toBeTruthy();
  });

  it('never sends email, IP, cookies, headers, answers or question content', async () => {
    start();
    setErrorIdentity({ userId: 'usr_1', role: 'STUDENT' });
    captureError(
      new Error('Could not save for a@b.com with token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln'),
      {
        extra: { questionText: 'What is 2+2?', selectedOption: 'B', password: 'p', note: 'ok' },
      },
    );
    await flushErrorTracking(500);
    const raw = fake.raw().join('');
    expect(raw).not.toContain('a@b.com');
    expect(raw).not.toContain('What is 2+2?');
    expect(raw).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(raw).not.toContain('"password":"p"');
    const [event] = fake.events();
    expect(event?.request).toBeUndefined();
    expect(event?.user?.ip_address).toBeUndefined();
  });
});

describe('breadcrumbs', () => {
  it('records safe breadcrumbs from the logger and explicit calls, with templated routes only', async () => {
    start();
    recordBreadcrumb('exam.paper_loaded', 'info', {
      route: '/api/v1/exam-attempts/12345/questions?x=1',
      answer: 'B',
    });
    logger.info('answer saved', {
      operation: 'exam.answer.save',
      attemptId: 'att-1',
      statusCode: 200,
    });
    captureError(new Error('later failure'), { operation: 'exam.submit' });
    const [event] = await sentEvents();
    const crumbs = event?.breadcrumbs ?? [];
    const messages = crumbs.map((crumb) => crumb.message);
    expect(messages).toContain('exam.paper_loaded');
    expect(messages).toContain('exam.answer.save');
    const paper = crumbs.find((crumb) => crumb.message === 'exam.paper_loaded');
    expect(JSON.stringify(paper)).not.toContain('12345');
    expect(JSON.stringify(paper)).not.toContain('"answer"');
  });
});

describe('filtering, grouping and de-duplication', () => {
  it('reports one error object once and the same failure only once per window', async () => {
    start();
    const error = new Error('render failed');
    expect(captureError(error, { component: 'react-render' })).toBeTruthy();
    expect(captureError(error, { component: 'react-render' })).toBeNull();
    expect(captureError(new Error('render failed'), { component: 'react-render' })).toBeNull();
    expect(getDroppedCounts()['already-captured']).toBe(1);
    expect(getDroppedCounts().duplicate).toBe(1);
    expect(await sentEvents()).toHaveLength(1);
  });

  it('groups the same operation into one issue whatever the ids in the message', async () => {
    start();
    captureError(new Error('save failed for attempt 11'), {
      operation: 'exam.answer.save',
      errorCode: 'X',
      component: 'api',
    });
    resetCaptureState();
    captureError(new Error('save failed for attempt 22'), {
      operation: 'exam.answer.save',
      errorCode: 'X',
      component: 'api',
    });
    const events = await sentEvents();
    expect(events).toHaveLength(2);
    expect(events[0]?.fingerprint).toEqual(events[1]?.fingerprint);
  });

  it('ignores aborted requests and resize-observer noise', () => {
    start();
    const abort = new Error('cancelled');
    abort.name = 'AbortError';
    expect(captureError(abort)).toBeNull();
    expect(
      captureError(new Error('ResizeObserver loop completed with undelivered notifications.')),
    ).toBeNull();
  });

  it('rate limits a flood of different errors and counts what it drops', async () => {
    start({ maxEventsPerMinute: 3 });
    for (let index = 0; index < 8; index += 1) {
      captureError(new Error(`distinct failure ${String.fromCharCode(97 + index)}`), {
        operation: `op.${String(index)}`,
      });
    }
    expect(await sentEvents()).toHaveLength(3);
    expect(getDroppedCounts()['rate-limit']).toBeGreaterThan(0);
  });

  it('keeps working when the transport is down', async () => {
    fake = createFakeTransport({ fail: true });
    initErrorTracking({ dsn: TEST_DSN, transport: fake.transport });
    expect(() => captureError(new Error('nobody receives this'))).not.toThrow();
    await expect(flushErrorTracking(200)).resolves.toBeUndefined();
  });
});

describe('API failures', () => {
  const api = (kind: ApiError['kind'], status?: number) => new ApiError(kind, { status });

  it('reports server failures, exam-critical network failures, and nothing user-caused', async () => {
    start();
    expect(
      reportApiError(api('server', 500), {
        operation: 'exam.submit',
        route: '/exam-attempts/1/submit',
      }),
    ).toBeTruthy();
    expect(
      reportApiError(api('network'), { operation: 'exam.answers.sync', critical: true }),
    ).toBeTruthy();
    expect(reportApiError(api('network'), { operation: 'public.page' })).toBeNull();
    for (const [kind, status] of [
      ['validation', 400],
      ['unauthorized', 401],
      ['forbidden', 403],
      ['notFound', 404],
      ['conflict', 409],
      ['rateLimited', 429],
      ['cancelled', undefined],
    ] as const) {
      expect(reportApiError(api(kind, status), { operation: 'x', critical: true })).toBeNull();
    }
    const events = await sentEvents();
    expect(events).toHaveLength(2);
    expect(events[0]?.level).toBe('error');
    expect(events[1]?.level).toBe('warning');
    expect(events[0]?.tags?.component).toBe('api');
  });
});

describe('support lookup failures', () => {
  it('reports a support lookup failure without the request, the response or the cause', async () => {
    start();
    const SECRET = 'student-activity-marker-9f3';
    const cause = Object.assign(new Error('axios failure'), {
      config: { url: '/admin/support/attempts/abc/timeline' },
      response: { data: { items: [{ description: SECRET }] } },
    });
    const error = new ApiError('server', { status: 500, cause, correlationId: 'cor_support1' });

    expect(
      reportApiError(error, {
        operation: 'support.attempt_timeline',
        route: '/admin/support/attempts/:id/timeline',
        correlationId: 'cor_support1',
      }),
    ).toBeTruthy();

    await flushErrorTracking(500);
    expect(fake.raw().join('')).not.toContain(SECRET);
    const events = fake.events();
    expect(events).toHaveLength(1);
    expect(events[0]?.tags?.operation).toBe('support.attempt_timeline');
  });
});
