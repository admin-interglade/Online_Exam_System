import { afterEach, describe, expect, it, vi } from 'vitest';

import { logger } from './logger';
import { installNetworkLogging } from './network-logging';

describe('network logging', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs one disconnect and one reconnect per outage, sharing the id', () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
    const stop = installNetworkLogging(window);
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));
    window.dispatchEvent(new Event('online'));
    stop();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(info).toHaveBeenCalledTimes(1);
    const down = (warn.mock.calls[0]?.[1] as { correlationId: string }).correlationId;
    const up = (info.mock.calls[0]?.[1] as { correlationId: string }).correlationId;
    expect(up).toBe(down);
  });
});
