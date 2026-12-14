import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { logger } from '@/services/logger';
import { correlation } from '@/services/logger/correlation-scope';

import { resetCaptureState } from './capture';
import { closeErrorTracking, flushErrorTracking, initErrorTracking } from './init';
import { watchRouterBreadcrumbs } from './router-breadcrumbs';
import { createFakeTransport, type FakeTransport, TEST_DSN } from './test-support';

let fake: FakeTransport;

beforeEach(() => {
  resetCaptureState();
  correlation.reset();
  fake = createFakeTransport();
  initErrorTracking({ dsn: TEST_DSN, transport: fake.transport });
});

afterEach(async () => {
  await closeErrorTracking();
  vi.restoreAllMocks();
});

async function events() {
  await flushErrorTracking(500);
  return fake.events();
}

describe('global handlers', () => {
  it('reports an unhandled exception', async () => {
    const error = new Error('unhandled boom');
    window.dispatchEvent(new ErrorEvent('error', { error, message: error.message }));
    const [event] = await events();
    expect(event?.exception?.values?.[0]?.value).toBe('unhandled boom');
    expect(event?.tags?.component).toBe('global');
    expect(event?.level).toBe('error');
  });

  it('reports an unhandled promise rejection, including a non-Error reason', async () => {
    window.dispatchEvent(
      Object.assign(new Event('unhandledrejection'), { reason: new Error('rejected') }),
    );
    window.dispatchEvent(
      Object.assign(new Event('unhandledrejection'), { reason: 'plain text reason' }),
    );
    const all = await events();
    expect(all.map((event) => event.exception?.values?.[0]?.value)).toEqual(
      expect.arrayContaining(['rejected', 'plain text reason']),
    );
    expect(all.every((event) => event.tags?.component === 'global-promise')).toBe(true);
  });

  it('does not report resource load errors without an error object, nor ResizeObserver noise', async () => {
    window.dispatchEvent(new ErrorEvent('error', { message: '' }));
    window.dispatchEvent(
      new ErrorEvent('error', {
        error: new Error('ResizeObserver loop completed with undelivered notifications.'),
        message: 'ResizeObserver loop completed with undelivered notifications.',
      }),
    );
    expect(await events()).toHaveLength(0);
  });

  it('treats a failed lazy chunk as a warning and reloads at most once', async () => {
    const reload = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({
      reload,
      pathname: '/app/dashboard',
    } as unknown as Location);
    window.sessionStorage.removeItem('oes.chunk-reload-at');
    const chunk = () =>
      window.dispatchEvent(
        Object.assign(new Event('unhandledrejection'), {
          reason: new TypeError('Failed to fetch dynamically imported module: /assets/x.js'),
        }),
      );
    chunk();
    chunk();
    const [event] = await events();
    expect(event?.level).toBe('warning');
    expect(event?.tags?.component).toBe('route-chunk');
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('log bridge', () => {
  it('reports an ERROR log line once, with its operation', async () => {
    logger.error('Could not decode the paper', { operation: 'exam.paper', errorCode: 'BAD_PAPER' });
    const [event] = await events();
    expect(event?.tags?.operation).toBe('exam.paper');
    expect(event?.tags?.component).toBe('logger');
  });

  it('reports an exam-critical WARN line, not an API-interceptor line (those have a route)', async () => {
    logger.warn('Answer sync failed', { operation: 'exam.answers.sync' });
    logger.warn('exam.answers.sync failed', { operation: 'exam.answers.sync', route: '/x' });
    logger.warn('Something else', { operation: 'proctoring.unknown' });
    const all = await events();
    expect(all).toHaveLength(1);
    expect(all[0]?.level).toBe('warning');
  });
});

describe('route breadcrumbs', () => {
  it('records one breadcrumb per route change, with templates only', async () => {
    let listener: (state: { location: { pathname: string } }) => void = () => undefined;
    watchRouterBreadcrumbs({
      subscribe: (fn) => {
        listener = fn;
        return () => undefined;
      },
    });
    listener({ location: { pathname: '/app/exams/12345' } });
    listener({ location: { pathname: '/app/exams/12345' } });
    listener({ location: { pathname: '/app/dashboard' } });
    window.dispatchEvent(
      new ErrorEvent('error', { error: new Error('after navigation'), message: 'x' }),
    );
    const [event] = await events();
    const navigations = (event?.breadcrumbs ?? []).filter(
      (crumb) => crumb.message === 'navigation',
    );
    expect(navigations).toHaveLength(2);
    expect(JSON.stringify(navigations)).not.toContain('12345');
  });
});
