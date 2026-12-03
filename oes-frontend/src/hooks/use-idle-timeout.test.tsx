import { type ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { act, fireEvent, renderHook } from '@testing-library/react';

import { type SessionPolicy } from '@/types/auth';

import { useIdleTimeout } from './use-idle-timeout';

const ADMIN_POLICY: SessionPolicy = {
  rememberMe: false,
  expiresAt: Date.now() + 3_600_000,
  absoluteExpiresAt: Date.now() + 3_600_000,
  idleTimeoutSeconds: 120,
  idleWarningSeconds: 60,
  idleTimeoutEnforced: true,
  examInProgress: false,
};

const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>;

function setup(policy: SessionPolicy | null, keepAlive = vi.fn(() => Promise.resolve(true))) {
  const onTimeout = vi.fn();
  const hook = renderHook(() => useIdleTimeout(policy, { keepAlive, onTimeout }), { wrapper });
  return { hook, keepAlive, onTimeout };
}

const advance = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

describe('useIdleTimeout (administrative sessions)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('warns before the timeout and signs out when it is reached', async () => {
    const { hook, onTimeout } = setup(ADMIN_POLICY);
    await advance(59_000);
    expect(hook.result.current.warning).toBe(false);
    await advance(2_000);
    expect(hook.result.current.warning).toBe(true);
    expect(hook.result.current.remainingMs).toBeLessThanOrEqual(60_000);
    await advance(60_000);
    expect(onTimeout).toHaveBeenCalledWith('idle');
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  it('restarts the timer on keyboard or pointer activity', async () => {
    const { hook, onTimeout } = setup(ADMIN_POLICY);
    await advance(50_000);
    fireEvent.keyDown(window, { key: 'a' });
    await advance(50_000);
    expect(hook.result.current.warning).toBe(false);
    expect(onTimeout).not.toHaveBeenCalled();
  });

  it('ignores stray input during the warning; only "Stay signed in" continues', async () => {
    const { hook, keepAlive, onTimeout } = setup(ADMIN_POLICY);
    await advance(61_000);
    fireEvent.pointerMove(window);
    await advance(1_000);
    expect(hook.result.current.warning).toBe(true);

    await act(async () => {
      await hook.result.current.continueSession();
    });
    expect(keepAlive).toHaveBeenCalled();
    expect(hook.result.current.warning).toBe(false);
    await advance(60_000);
    expect(onTimeout).not.toHaveBeenCalled();
  });

  it('signs out when the server says the session already ended', async () => {
    const { hook, onTimeout } = setup(
      ADMIN_POLICY,
      vi.fn(() => Promise.resolve(false)),
    );
    await advance(61_000);
    await act(async () => {
      await hook.result.current.continueSession();
    });
    expect(onTimeout).toHaveBeenCalledWith('expired');
  });

  it('does not run for students or during an exam (not enforced by the backend)', async () => {
    const { hook, onTimeout } = setup({ ...ADMIN_POLICY, idleTimeoutEnforced: false });
    await advance(300_000);
    expect(hook.result.current.warning).toBe(false);
    expect(onTimeout).not.toHaveBeenCalled();
  });
});
