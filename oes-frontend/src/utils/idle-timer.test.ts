import { describeDuration, formatCountdown, idlePhase, keepAliveIntervalMs } from './idle-timer';

const TIMING = { idleTimeoutSeconds: 900, idleWarningSeconds: 60 };

describe('idle timer', () => {
  it('is active until the warning window, then warns, then times out', () => {
    expect(idlePhase(839_000, 0, TIMING)).toEqual({ phase: 'active', remainingMs: 61_000 });
    expect(idlePhase(840_000, 0, TIMING)).toEqual({ phase: 'warning', remainingMs: 60_000 });
    expect(idlePhase(900_000, 0, TIMING)).toEqual({ phase: 'timed-out', remainingMs: 0 });
  });

  it('never warns when the warning is off', () => {
    const timing = { idleTimeoutSeconds: 900, idleWarningSeconds: 0 };
    expect(idlePhase(899_000, 0, timing).phase).toBe('active');
  });

  it('keeps the server informed at a third of the timeout, between 1 and 5 minutes', () => {
    expect(keepAliveIntervalMs(900)).toBe(300_000);
    expect(keepAliveIntervalMs(60)).toBe(60_000);
    expect(keepAliveIntervalMs(3_600)).toBe(300_000);
  });

  it('formats the countdown and durations', () => {
    expect(formatCountdown(65_000)).toBe('1:05');
    expect(formatCountdown(8_100)).toBe('0:09');
    expect(describeDuration(900)).toBe('15 minutes');
    expect(describeDuration(60)).toBe('1 minute');
    expect(describeDuration(90)).toBe('90 seconds');
  });
});
