import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { correlation } from '@/services/logger/correlation-scope';

import { resetCaptureState } from './capture';
import { AppErrorBoundary } from './error-boundary';
import { closeErrorTracking, flushErrorTracking, initErrorTracking } from './init';
import { createFakeTransport, type FakeTransport, TEST_DSN } from './test-support';

let fake: FakeTransport;
let shouldThrow = true;

function Bomb({ label = 'child' }: { label?: string }) {
  if (shouldThrow) throw new Error('secret internal failure at /srv/app/stack.ts:12');
  return <p>{label} works</p>;
}

function Parent() {
  const [count, setCount] = useState(0);
  return (
    <AppErrorBoundary scope="exam">
      <button type="button" onClick={() => setCount(count + 1)}>
        rerender {count}
      </button>
      <Bomb />
    </AppErrorBoundary>
  );
}

beforeEach(() => {
  shouldThrow = true;
  resetCaptureState();
  correlation.reset();
  fake = createFakeTransport();
  initErrorTracking({ dsn: TEST_DSN, transport: fake.transport });
  // React logs the caught error to the console; keep the test output clean.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  await closeErrorTracking();
  vi.restoreAllMocks();
});

describe('AppErrorBoundary', () => {
  it('shows a friendly fallback with a reference and no technical details', () => {
    render(
      <AppErrorBoundary scope="root">
        <Bomb />
      </AppErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong');
    expect(screen.getByText(/Reference: cor_/)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('secret internal failure');
    expect(document.body).not.toHaveTextContent('stack.ts');
    expect(screen.getByRole('button', { name: /reload page/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /back to dashboard/i })).toBeInTheDocument();
  });

  it('reports the render error once, with the component stack and the exam operation', async () => {
    render(<Parent />);
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    await flushErrorTracking(500);
    const events = fake.events();
    expect(events).toHaveLength(1);
    expect(events[0]?.tags?.component).toBe('react-render');
    expect(events[0]?.tags?.operation).toBe('exam.render');
    expect(events[0]?.contexts?.react).toBeTruthy();
  });

  it('recovers when the user retries and the problem is gone', async () => {
    render(
      <AppErrorBoundary scope="route">
        <Bomb label="page" />
      </AppErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toBeInTheDocument();
    shouldThrow = false;
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(screen.getByText('page works')).toBeInTheDocument();
  });

  it('keeps children untouched when nothing fails', () => {
    shouldThrow = false;
    render(
      <AppErrorBoundary>
        <Bomb label="all" />
      </AppErrorBoundary>,
    );
    expect(screen.getByText('all works')).toBeInTheDocument();
  });
});
