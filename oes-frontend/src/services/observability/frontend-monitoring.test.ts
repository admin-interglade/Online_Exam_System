import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FrontendMonitoring, telemetryEnabled } from './frontend-monitoring';
import { type WatchableRouter, watchRouter } from './router-monitoring';

const URL = 'https://api.example.org/api/v1/client-telemetry';

function monitorWith(options: { send?: (url: string, body: string) => void; url?: string | null }) {
  let clock = 1_000;
  const monitor = new FrontendMonitoring({
    url: options.url === undefined ? URL : options.url,
    send: options.send,
    flushIntervalMs: 30_000,
    now: () => clock,
  });
  return {
    monitor,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe('FrontendMonitoring', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('collects and ships nothing when it has no URL (tests, disabled)', () => {
    const send = vi.fn();
    const { monitor } = monitorWith({ url: null, send });
    monitor.duration('frontend_api_request_duration_ms', 10, { route: '/x' });
    monitor.count('frontend_js_error_total', { operation: 'error' });
    monitor.start();
    vi.advanceTimersByTime(60_000);
    expect(monitor.aggregator.isEmpty).toBe(true);
    expect(send).not.toHaveBeenCalled();
  });

  it('flushes every 30 seconds and not when there is nothing to send', () => {
    const send = vi.fn();
    const { monitor } = monitorWith({ send });
    monitor.start();
    vi.advanceTimersByTime(30_000);
    expect(send).not.toHaveBeenCalled();
    monitor.duration('frontend_api_request_duration_ms', 10, { route: '/x', status: '200' });
    vi.advanceTimersByTime(30_000);
    expect(send).toHaveBeenCalledTimes(1);
    const [url, body] = send.mock.calls[0] as [string, string];
    expect(url).toBe(URL);
    expect(JSON.parse(body)).toEqual({
      metrics: [
        expect.objectContaining({
          name: 'frontend_api_request_duration_ms',
          count: 1,
          labels: { route: '/x', status: '200' },
        }),
      ],
    });
    expect(monitor.aggregator.isEmpty).toBe(true);
    monitor.stop();
  });

  it('flushes on demand (page hidden) and ignores a failing send', () => {
    const send = vi.fn(() => {
      throw new Error('offline');
    });
    const { monitor } = monitorWith({ send });
    monitor.count('frontend_api_error_total', { route: '/x', status: '500' });
    expect(() => {
      monitor.flush();
    }).not.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('times async work whether it succeeds or fails', async () => {
    const { monitor, advance } = monitorWith({ send: vi.fn() });
    await monitor.time('frontend_exam_operation_duration_ms', () => {
      advance(120);
      return Promise.resolve('ok');
    });
    await expect(
      monitor.time('frontend_exam_operation_duration_ms', () => {
        advance(80);
        return Promise.reject(new Error('boom'));
      }),
    ).rejects.toThrow('boom');
    const [metric] = monitor.aggregator.drain();
    expect(metric?.count).toBe(2);
    expect(metric?.sum).toBe(200);
  });

  it('counts JavaScript errors by kind and never their message', () => {
    const { monitor } = monitorWith({ send: vi.fn() });
    monitor.errorCaught('error');
    monitor.errorCaught('unhandledrejection');
    const drained = JSON.stringify(monitor.aggregator.drain());
    expect(drained).toContain('"operation":"error"');
    expect(drained).toContain('"operation":"unhandledrejection"');
    expect(drained).not.toContain('message');
  });

  it('reports the exam player init time once, from the navigation start', () => {
    const { monitor, advance } = monitorWith({ send: vi.fn() });
    monitor.navigationStarted();
    advance(700);
    monitor.examPlayerReady();
    advance(500);
    monitor.examPlayerReady();
    const [metric] = monitor.aggregator.drain();
    expect(metric?.name).toBe('frontend_exam_operation_duration_ms');
    expect(metric?.labels?.operation).toBe('player_init');
    expect(metric?.count).toBe(1);
    expect(metric?.sum).toBe(700);
  });

  it('observes window errors and removes its listeners', () => {
    const { monitor } = monitorWith({ send: vi.fn() });
    const stop = monitor.observeErrors(window);
    window.dispatchEvent(new Event('error'));
    expect(monitor.aggregator.size).toBe(1);
    stop();
    window.dispatchEvent(new Event('error'));
    expect(monitor.aggregator.drain()[0]?.count).toBe(1);
  });
});

describe('telemetryEnabled', () => {
  it('is off in tests and when switched off, opt-in in development, on elsewhere', () => {
    expect(telemetryEnabled('test', false, undefined)).toBe(false);
    expect(telemetryEnabled('production', false, undefined)).toBe(true);
    expect(telemetryEnabled('production', false, 'false')).toBe(false);
    expect(telemetryEnabled('production', false, 'OFF')).toBe(false);
    expect(telemetryEnabled('development', true, undefined)).toBe(false);
    expect(telemetryEnabled('development', true, 'true')).toBe(true);
  });
});

describe('watchRouter', () => {
  it('records the time between leaving idle and returning to idle, by route template', () => {
    let clock = 0;
    const monitor = new FrontendMonitoring({ url: URL, send: vi.fn(), now: () => clock });
    let listener: Parameters<WatchableRouter['subscribe']>[0] = () => undefined;
    const router: WatchableRouter = {
      subscribe: (next) => {
        listener = next;
        return () => undefined;
      },
    };
    watchRouter(router, monitor);
    listener({ navigation: { state: 'loading' }, location: { pathname: '/app' } });
    clock = 250;
    listener({
      navigation: { state: 'idle' },
      location: { pathname: '/app/student/exams/0a1b2c3d-1111-2222-3333-444455556666' },
    });
    const [metric] = monitor.aggregator.drain();
    expect(metric?.name).toBe('frontend_route_change_duration_ms');
    expect(metric?.labels?.route).toBe('/app/student/exams/:id');
    expect(metric?.sum).toBe(250);
  });
});
