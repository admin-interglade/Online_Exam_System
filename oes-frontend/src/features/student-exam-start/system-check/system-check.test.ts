import { describe, expect, it, vi } from 'vitest';

import { fakeEnvironment, REQUIREMENTS } from '../test-support';
import { summarize } from './aggregate';
import { evaluateBrowser, parseUserAgent, readBrowser } from './browser';
import { checkMediaDevice } from './devices';
import { evaluateFullscreen } from './fullscreen';
import { classifyLatency, evaluateInternet, median, megabitsPerSecond } from './internet';
import { buildLog, cleanDetails, newCheckSessionId } from './log';
import { evaluateResolution } from './resolution';
import { runCheck } from './run-checks';
import { type CheckRow } from './types';

const UA = {
  chrome:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36',
  edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.2210.91',
  firefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0',
  safari:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15',
  opera:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 OPR/106.0.0.0',
  chromeIos:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.6099.119 Mobile/15E148 Safari/604.1',
  oldChrome:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/80.0.0.0 Safari/537.36',
};

describe('browser detection', () => {
  it('reads the name and major version from a user agent', () => {
    expect(parseUserAgent(UA.chrome)).toEqual({ name: 'Chrome', version: 156 });
    expect(parseUserAgent(UA.edge)).toEqual({ name: 'Edge', version: 120 });
    expect(parseUserAgent(UA.firefox)).toEqual({ name: 'Firefox', version: 121 });
    expect(parseUserAgent(UA.safari)).toEqual({ name: 'Safari', version: 17 });
    expect(parseUserAgent(UA.opera)).toEqual({ name: 'Opera', version: 106 });
    expect(parseUserAgent(UA.chromeIos)).toEqual({ name: 'Chrome', version: 120 });
    expect(parseUserAgent('curl/8.0')).toEqual({ name: null, version: null });
  });

  it('prefers userAgentData brands when present', () => {
    expect(
      readBrowser({
        userAgent: UA.chrome,
        userAgentData: {
          brands: [
            { brand: 'Not A;Brand', version: '99' },
            { brand: 'Chromium', version: '120' },
            { brand: 'Microsoft Edge', version: '120' },
          ],
        },
      }),
    ).toEqual({ name: 'Edge', version: 120 });
    expect(readBrowser({ userAgent: UA.firefox, userAgentData: { brands: [] } })).toEqual({
      name: 'Firefox',
      version: 121,
    });
  });

  it('compares with the supported list the server sent', () => {
    const supported = REQUIREMENTS.supportedBrowsers;
    expect(evaluateBrowser({ name: 'Chrome', version: 156 }, supported)).toMatchObject({
      status: 'PASSED',
      details: { browser: 'Chrome', version: '156' },
    });
    const old = evaluateBrowser({ name: 'Chrome', version: 80 }, supported);
    expect(old.status).toBe('FAILED');
    expect(old.action).toMatch(/Update Chrome to version 100/);
    const unsupported = evaluateBrowser({ name: 'Opera', version: 106 }, supported);
    expect(unsupported.status).toBe('FAILED');
    expect(unsupported.action).toMatch(/Chrome 100 or newer/);
    expect(evaluateBrowser({ name: null, version: null }, supported).status).toBe('WARNING');
    // The list is the server's: a different list gives a different verdict.
    expect(
      evaluateBrowser({ name: 'Opera', version: 106 }, [{ name: 'Opera', minVersion: 100 }]).status,
    ).toBe('PASSED');
    expect(evaluateBrowser({ name: 'chrome', version: 100 }, supported).status).toBe('PASSED');
  });
});

describe('screen resolution', () => {
  const min = { width: 1024, height: 768 };
  it('passes when the screen and the window are large enough', () => {
    expect(
      evaluateResolution(
        { screenWidth: 1920, screenHeight: 1080, innerWidth: 1440, innerHeight: 800 },
        min,
      ),
    ).toMatchObject({ status: 'PASSED', details: { width: 1440, height: 800 } });
  });
  it('fails when the screen is too small, whichever way it is turned', () => {
    const phone = evaluateResolution(
      { screenWidth: 390, screenHeight: 844, innerWidth: 390, innerHeight: 700 },
      min,
    );
    expect(phone.status).toBe('FAILED');
    expect(phone.action).toMatch(/larger screen/);
    expect(
      evaluateResolution(
        { screenWidth: 768, screenHeight: 1024, innerWidth: 768, innerHeight: 1024 },
        min,
      ).status,
    ).toBe('PASSED');
  });
  it('only warns when the window is too small', () => {
    const small = evaluateResolution(
      { screenWidth: 1920, screenHeight: 1080, innerWidth: 800, innerHeight: 600 },
      min,
    );
    expect(small.status).toBe('WARNING');
    expect(small.action).toMatch(/Enlarge or maximise/);
  });
});

describe('internet', () => {
  const requirement = REQUIREMENTS.internet;
  it('takes the median of the round trips', () => {
    expect(median([30, 10, 20])).toBe(20);
    expect(median([10, 20, 30, 40])).toBe(25);
    expect(median([])).toBeNull();
  });
  it('classifies latency with the warn and max limits', () => {
    expect(classifyLatency(300, 300, 800)).toBe('PASSED');
    expect(classifyLatency(301, 300, 800)).toBe('WARNING');
    expect(classifyLatency(800, 300, 800)).toBe('WARNING');
    expect(classifyLatency(801, 300, 800)).toBe('FAILED');
  });
  it('computes megabits per second', () => {
    expect(megabitsPerSecond(125_000, 1000)).toBeCloseTo(1, 5);
    expect(megabitsPerSecond(1_000_000, 500)).toBeCloseTo(16, 5);
    expect(megabitsPerSecond(0, 100)).toBe(0);
    expect(megabitsPerSecond(1000, 0)).toBeGreaterThan(0);
  });
  it('fails offline and when the server cannot be reached', () => {
    expect(
      evaluateInternet({ online: false, latencies: [], downloadMbps: null }, requirement),
    ).toMatchObject({
      status: 'FAILED',
      message: 'You appear to be offline.',
    });
    expect(
      evaluateInternet({ online: true, latencies: [], downloadMbps: null }, requirement).message,
    ).toBe('The exam server could not be reached.');
  });
  it('grades the latency and reports it', () => {
    expect(
      evaluateInternet({ online: true, latencies: [40, 50, 60], downloadMbps: null }, requirement),
    ).toMatchObject({
      status: 'PASSED',
      details: { latencyMs: 50 },
    });
    expect(
      evaluateInternet({ online: true, latencies: [400], downloadMbps: null }, requirement).status,
    ).toBe('WARNING');
    expect(
      evaluateInternet({ online: true, latencies: [900], downloadMbps: null }, requirement).status,
    ).toBe('FAILED');
  });
  it('applies the minimum download speed only when it was measured, and only warns', () => {
    const limited = { ...requirement, minDownloadMbps: 5 };
    const slow = evaluateInternet({ online: true, latencies: [40], downloadMbps: 1.234 }, limited);
    expect(slow.status).toBe('WARNING');
    expect(slow.details).toMatchObject({ latencyMs: 40, downloadMbps: 1.2 });
    expect(
      evaluateInternet({ online: true, latencies: [40], downloadMbps: 9 }, limited).status,
    ).toBe('PASSED');
    // No measurement: nothing to apply.
    expect(
      evaluateInternet({ online: true, latencies: [40], downloadMbps: null }, limited).status,
    ).toBe('PASSED');
    // A failing latency stays failed whatever the speed.
    expect(
      evaluateInternet({ online: true, latencies: [999], downloadMbps: 50 }, limited).status,
    ).toBe('FAILED');
  });
  it('measures three round trips, and the speed test only when the exam asks for it', async () => {
    const quiet = fakeEnvironment({ pingMs: 40 });
    const ping = vi.spyOn(quiet, 'ping');
    const download = vi.spyOn(quiet, 'download');
    const result = await runCheck('INTERNET', quiet, REQUIREMENTS);
    expect(ping).toHaveBeenCalledTimes(3);
    expect(download).not.toHaveBeenCalled();
    expect(result).toMatchObject({ status: 'PASSED', details: { latencyMs: 40 } });

    const fast = fakeEnvironment({ pingMs: 40, downloadBytes: 125_000, downloadMs: 1000 });
    const withSpeed = {
      ...REQUIREMENTS,
      internet: { ...REQUIREMENTS.internet, speedTest: true, minDownloadMbps: 5 },
    };
    const speedy = vi.spyOn(fast, 'download');
    const checked = await runCheck('INTERNET', fast, withSpeed);
    expect(speedy).toHaveBeenCalledWith(65536);
    expect(checked.status).toBe('WARNING'); // 1 Mbps is under the 5 Mbps asked for
    expect(checked.details).toMatchObject({ downloadMbps: 1 });

    expect(
      (await runCheck('INTERNET', fakeEnvironment({ pingFails: true }), REQUIREMENTS)).status,
    ).toBe('FAILED');
    expect(
      (await runCheck('INTERNET', fakeEnvironment({ online: false }), REQUIREMENTS)).message,
    ).toMatch(/offline/);
  });
});

describe('camera and microphone', () => {
  it('passes when access works, and stops every track right away', async () => {
    const environment = fakeEnvironment();
    const result = await checkMediaDevice('webcam', 'REQUIRED', environment.mediaDevices);
    expect(result).toMatchObject({ status: 'PASSED', message: 'Camera access works.' });
    expect(environment.tracks).toHaveLength(1);
    expect(environment.tracks[0]?.stop).toHaveBeenCalledTimes(1);
    const mic = await checkMediaDevice('microphone', 'REQUIRED', environment.mediaDevices);
    expect(mic.message).toBe('Microphone access works.');
    expect(environment.tracks.every((track) => track.stop.mock.calls.length === 1)).toBe(true);
  });

  it('fails a required device whose permission was denied, with what to do', async () => {
    const environment = fakeEnvironment({ mediaError: { video: 'NotAllowedError' } });
    const result = await checkMediaDevice('webcam', 'REQUIRED', environment.mediaDevices);
    expect(result.status).toBe('FAILED');
    expect(result.action).toMatch(/Allow camera access/);
    expect(environment.tracks).toHaveLength(0);
  });

  it('only warns for an optional device', async () => {
    const denied = fakeEnvironment({ mediaError: { audio: 'NotAllowedError' } });
    expect((await checkMediaDevice('microphone', 'OPTIONAL', denied.mediaDevices)).status).toBe(
      'WARNING',
    );
  });

  it('explains a missing device, a busy device and an unsupported browser', async () => {
    const none = fakeEnvironment({ devices: ['audioinput'] });
    const missing = await checkMediaDevice('webcam', 'REQUIRED', none.mediaDevices);
    expect(missing).toMatchObject({ status: 'FAILED', message: 'No camera was found.' });
    expect(missing.action).toMatch(/Connect a camera/);
    expect(none.tracks).toHaveLength(0);

    const busy = fakeEnvironment({ mediaError: { video: 'NotReadableError' } });
    expect((await checkMediaDevice('webcam', 'REQUIRED', busy.mediaDevices)).action).toMatch(
      /Close other apps/,
    );

    expect((await checkMediaDevice('webcam', 'REQUIRED', undefined)).message).toMatch(
      /cannot access the camera/,
    );
    const other = fakeEnvironment({ mediaError: { video: 'WeirdError' } });
    expect((await checkMediaDevice('webcam', 'REQUIRED', other.mediaDevices)).status).toBe(
      'FAILED',
    );
  });

  it('does not touch a device that is not required', async () => {
    const environment = fakeEnvironment();
    const enumerate = vi.spyOn(
      environment.mediaDevices ?? { enumerateDevices: vi.fn() },
      'enumerateDevices',
    );
    const result = await checkMediaDevice('webcam', 'NOT_REQUIRED', environment.mediaDevices);
    expect(result).toMatchObject({
      status: 'NOT_REQUIRED',
      message: 'Not required for this exam.',
    });
    expect(enumerate).not.toHaveBeenCalled();
    expect(environment.tracks).toHaveLength(0);
  });
});

describe('fullscreen', () => {
  it('is not passed until the browser confirms it, when required', () => {
    expect(evaluateFullscreen('REQUIRED', 'AVAILABLE')).toMatchObject({
      status: 'FAILED',
      message: 'Fullscreen has not been tested yet.',
    });
    expect(evaluateFullscreen('REQUIRED', 'CONFIRMED').status).toBe('PASSED');
    expect(evaluateFullscreen('REQUIRED', 'UNSUPPORTED').status).toBe('FAILED');
    expect(evaluateFullscreen('REQUIRED', 'BLOCKED').action).toMatch(/Enter fullscreen/);
  });
  it('is advisory when optional and ignored when not required', () => {
    expect(evaluateFullscreen('OPTIONAL', 'AVAILABLE').status).toBe('PASSED');
    expect(evaluateFullscreen('OPTIONAL', 'UNSUPPORTED').status).toBe('WARNING');
    expect(evaluateFullscreen('NOT_REQUIRED', 'UNSUPPORTED')).toMatchObject({
      status: 'NOT_REQUIRED',
      message: 'Not required for this exam.',
    });
  });
});

describe('summary of the checks', () => {
  const row = (check: CheckRow['check'], status: CheckRow['status']): CheckRow => ({
    check,
    status,
    message: status,
    action: null,
  });
  const all = (
    overrides: Partial<Record<CheckRow['check'], CheckRow['status']>> = {},
  ): CheckRow[] =>
    (
      ['BROWSER', 'WEBCAM', 'MICROPHONE', 'INTERNET', 'SCREEN_RESOLUTION', 'FULLSCREEN'] as const
    ).map((check) =>
      row(check, overrides[check] ?? (check === 'FULLSCREEN' ? 'NOT_REQUIRED' : 'PASSED')),
    );

  it('lets the student continue when every mandatory check passed or warned', () => {
    expect(summarize(all(), REQUIREMENTS)).toMatchObject({ finished: true, canProceed: true });
    const warned = summarize(
      all({ INTERNET: 'WARNING', SCREEN_RESOLUTION: 'WARNING' }),
      REQUIREMENTS,
    );
    expect(warned.canProceed).toBe(true);
    expect(warned.warnings).toHaveLength(2);
  });
  it('blocks on a failed mandatory check and names it', () => {
    const summary = summarize(all({ BROWSER: 'FAILED' }), REQUIREMENTS);
    expect(summary.canProceed).toBe(false);
    expect(summary.blocking.map((item) => item.check)).toEqual(['BROWSER']);
  });
  it('does not proceed while a check is still running', () => {
    expect(summarize(all({ WEBCAM: 'CHECKING' }), REQUIREMENTS)).toMatchObject({
      finished: false,
      canProceed: false,
    });
    expect(summarize(all().slice(0, 3), REQUIREMENTS).finished).toBe(false);
  });
  it('treats a required camera or fullscreen as mandatory, and an optional one as advice', () => {
    expect(summarize(all({ WEBCAM: 'WARNING' }), REQUIREMENTS).canProceed).toBe(false);
    const optional = {
      ...REQUIREMENTS,
      webcam: 'OPTIONAL' as const,
      microphone: 'NOT_REQUIRED' as const,
    };
    expect(
      summarize(all({ WEBCAM: 'FAILED', MICROPHONE: 'NOT_REQUIRED' }), optional).canProceed,
    ).toBe(true);
    const needsFullscreen = { ...REQUIREMENTS, fullscreen: 'REQUIRED' as const };
    expect(summarize(all({ FULLSCREEN: 'FAILED' }), needsFullscreen).canProceed).toBe(false);
    expect(summarize(all({ FULLSCREEN: 'PASSED' }), needsFullscreen).canProceed).toBe(true);
  });
});

describe('the report to the server', () => {
  const rows: CheckRow[] = [
    {
      check: 'BROWSER',
      status: 'PASSED',
      message: 'ok',
      action: null,
      details: { browser: 'Chrome', version: '156' },
    },
    { check: 'WEBCAM', status: 'CHECKING', message: 'Checking…', action: null },
    {
      check: 'INTERNET',
      status: 'WARNING',
      message: 'slow',
      action: 'x',
      details: { latencyMs: 350 },
    },
  ];

  it('sends only finished checks, never CHECKING', () => {
    const log = buildLog('CHECK-ABC123DEF456', rows);
    expect(log?.checkSessionId).toBe('CHECK-ABC123DEF456');
    expect(log?.results.map((item) => item.check)).toEqual(['BROWSER', 'INTERNET']);
    expect(log?.results.every((item) => (item.status as string) !== 'CHECKING')).toBe(true);
    expect(log?.results[0]).toEqual({
      check: 'BROWSER',
      status: 'PASSED',
      message: 'ok',
      details: { browser: 'Chrome', version: '156' },
    });
    expect(buildLog('CHECK-ABC123DEF456', [rows[1] as CheckRow])).toBeNull();
  });
  it('keeps messages and details within what the server accepts', () => {
    const long = buildLog('CHECK-ABC123DEF456', [
      { check: 'BROWSER', status: 'PASSED', message: 'x'.repeat(500), action: null },
    ]);
    expect(long?.results[0]?.message).toHaveLength(300);
    const many = Object.fromEntries(
      Array.from({ length: 15 }, (_, index) => [`k${String(index)}`, index]),
    );
    expect(Object.keys(cleanDetails(many) ?? {})).toHaveLength(10);
    expect(cleanDetails({ a: 'y'.repeat(200), b: Number.NaN, c: true })).toEqual({
      a: 'y'.repeat(100),
      c: true,
    });
    expect(cleanDetails({})).toBeUndefined();
  });
  it('creates an id the server accepts, different every time', () => {
    const ids = new Set(Array.from({ length: 30 }, () => newCheckSessionId()));
    expect(ids.size).toBe(30);
    for (const id of ids) expect(id).toMatch(/^CHECK-[0-9A-F]{12}$/);
    expect(newCheckSessionId(() => new Uint8Array([1, 2, 3, 4, 5, 6]))).toBe('CHECK-010203040506');
  });
});
