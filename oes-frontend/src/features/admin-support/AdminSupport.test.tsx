import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { adminSupportService } from '@/services/admin-support/admin-support-service';
import { ApiError } from '@/services/api/api-error';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type AttemptTimeline, type StudentAttempts } from '@/types/admin-support';
import { hasAccess } from '@/utils/access-control';

import { SUPPORT_PATHS, SUPPORT_READ } from './access';
import { adminSupportModule } from './routes';

vi.setConfig({ testTimeout: 30_000 });

const STUDENT_ID = '123e4567-e89b-12d3-a456-426614174000';
const ATTEMPT_ID = '223e4567-e89b-12d3-a456-426614174001';

const attempts: StudentAttempts = {
  student: {
    studentId: STUDENT_ID,
    displayName: 'A. S.',
    schoolName: 'ABC School',
    categoryName: null,
  },
  attempts: [
    {
      attemptId: ATTEMPT_ID,
      examId: 'e1',
      examName: 'Level 1 Junior 2027',
      examLevel: 'LEVEL_1',
      attemptNumber: 1,
      status: 'SUBMITTED',
      startedAt: '2026-12-15T09:02:00Z',
      submittedAt: '2026-12-15T09:52:00Z',
    },
  ],
  truncated: false,
};

const timeline = (overrides: Partial<AttemptTimeline> = {}): AttemptTimeline => ({
  attempt: {
    attemptId: ATTEMPT_ID,
    studentId: STUDENT_ID,
    examId: 'e1',
    examName: 'Level 1 Junior 2027',
    examLevel: 'LEVEL_1',
    status: 'SUBMITTED',
    startedAt: '2026-12-15T09:02:00Z',
    submittedAt: '2026-12-15T09:52:00Z',
  },
  items: [
    {
      id: 'AUTH:1',
      occurredAt: '2026-12-15T09:00:00Z',
      type: 'LOGIN_SUCCESS',
      status: 'SUCCESS',
      title: 'Login successful',
      description: null,
      correlationId: 'cor_abc123',
      requestId: 'req_xyz789',
      service: 'oes-api',
      source: 'AUTH',
      metadata: { method: 'password', retries: 0 },
    },
    {
      id: 'NET:2',
      occurredAt: '2026-12-15T09:21:00Z',
      type: 'NETWORK_RECONNECTED',
      status: 'RECOVERED',
      title: 'Network reconnected',
      description: 'Pending answers synchronized.',
      correlationId: null,
      requestId: null,
      service: null,
      source: 'RUNNER',
      metadata: {},
    },
    {
      id: 'X:3',
      occurredAt: '2026-12-15T09:30:00Z',
      type: 'BRAND_NEW_EVENT',
      status: 'ESCALATED',
      title: 'Something new',
      description: null,
      correlationId: null,
      requestId: null,
      service: null,
      source: null,
      metadata: {},
    },
  ],
  pagination: { page: 1, limit: 50, totalItems: 120, totalPages: 3 },
  links: {
    dashboardUrl: 'https://grafana.example.org/d/attempt',
    logsUrl: 'http://insecure.example.org/logs',
    traceUrl: 'javascript:alert(1)',
    errorUrl: null,
  },
  ...overrides,
});

let attemptsSpy: MockInstance<typeof adminSupportService.studentAttempts>;
let timelineSpy: MockInstance<typeof adminSupportService.attemptTimeline>;

function signIn(permissions: string[] = ['support:read'], roles: string[] = ['PORTAL_ADMIN']) {
  store.dispatch(
    sessionEstablished({
      id: 'admin-1',
      displayName: 'Portal Admin',
      roles,
      permissions,
      dashboard: 'PORTAL_ADMIN',
    } as never),
  );
}

async function open(url: string, ready?: string | RegExp) {
  await act(() => router.navigate(url));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  if (ready) await screen.findByText(ready);
}

beforeEach(() => {
  queryClient.clear();
  signIn();
  attemptsSpy = vi.spyOn(adminSupportService, 'studentAttempts').mockResolvedValue(attempts);
  timelineSpy = vi.spyOn(adminSupportService, 'attemptTimeline').mockResolvedValue(timeline());
});

afterEach(() => {
  vi.restoreAllMocks();
  store.dispatch(sessionCleared());
});

describe('access', () => {
  it('shows the Support entry only to users with the support permission', () => {
    const entry = adminSupportModule.navigation?.[0];
    expect(entry?.access).toBe(SUPPORT_READ);
    const user = (roles: string[], permissions: string[]) =>
      ({ id: 'u', displayName: 'U', roles, permissions, dashboard: null }) as never;
    expect(hasAccess(user(['PORTAL_ADMIN'], ['support:read']), SUPPORT_READ)).toBe(true);
    expect(hasAccess(user(['ORGANIZATION_ADMIN'], ['support:read']), SUPPORT_READ)).toBe(true);
    expect(hasAccess(user(['SCHOOL_ADMIN'], ['support:read']), SUPPORT_READ)).toBe(true);
    expect(hasAccess(user(['SCHOOL_ADMIN'], ['exams:read']), SUPPORT_READ)).toBe(false);
    expect(hasAccess(user(['STUDENT'], ['support:read']), SUPPORT_READ)).toBe(false);
  });

  it('sends a user without the permission to the access-denied page on a direct visit', async () => {
    store.dispatch(sessionCleared());
    signIn(['exams:read']);
    await open(SUPPORT_PATHS.search);
    expect(
      await screen.findByText(/do not have permission to view this page/i),
    ).toBeInTheDocument();
    expect(attemptsSpy).not.toHaveBeenCalled();
    expect(timelineSpy).not.toHaveBeenCalled();
  });
});

describe('search', () => {
  it('refuses an empty or malformed student ID without asking the server', async () => {
    const user = userEvent.setup();
    await open(SUPPORT_PATHS.search, 'Student attempt timeline');
    await user.click(screen.getByRole('button', { name: 'Find attempts' }));
    expect(await screen.findByText('Enter the student ID.')).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'Student ID' }), 'STU-10001');
    await user.click(screen.getByRole('button', { name: 'Find attempts' }));
    expect(await screen.findByText(/student ID is not valid/i)).toBeInTheDocument();
    expect(attemptsSpy).not.toHaveBeenCalled();
  });

  it('has no email or mobile fields', async () => {
    await open(SUPPORT_PATHS.search, 'Student attempt timeline');
    expect(screen.queryByLabelText(/email/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/mobile|phone/i)).not.toBeInTheDocument();
  });

  it("lists the student's attempts with a link to each timeline", async () => {
    const user = userEvent.setup();
    await open(SUPPORT_PATHS.search, 'Student attempt timeline');
    await user.type(screen.getByRole('textbox', { name: 'Student ID' }), STUDENT_ID);
    await user.click(screen.getByRole('button', { name: 'Find attempts' }));
    expect(await screen.findByText('Level 1 Junior 2027')).toBeInTheDocument();
    expect(attemptsSpy).toHaveBeenCalledWith(STUDENT_ID, expect.anything());
    expect(screen.getByText('Level 1')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /View timeline/ })).toHaveAttribute(
      'href',
      SUPPORT_PATHS.timeline(ATTEMPT_ID),
    );
  });

  it('says so when the student has no attempts', async () => {
    attemptsSpy.mockResolvedValue({ ...attempts, attempts: [] });
    await open(`${SUPPORT_PATHS.search}?studentId=${STUDENT_ID}`, 'No attempts found');
  });

  it('opens a timeline directly from an attempt ID', async () => {
    const user = userEvent.setup();
    await open(SUPPORT_PATHS.search, 'Student attempt timeline');
    await user.click(screen.getByRole('tab', { name: 'Attempt ID' }));
    await user.type(screen.getByRole('textbox', { name: 'Attempt ID' }), ATTEMPT_ID);
    await user.click(screen.getByRole('button', { name: 'Open timeline' }));
    expect(await screen.findByText('Login successful')).toBeInTheDocument();
    expect(timelineSpy).toHaveBeenCalledWith(
      expect.objectContaining({ attemptId: ATTEMPT_ID, page: 1, limit: 50 }),
      expect.anything(),
    );
  });
});

describe('failures', () => {
  const failWith = (kind: ConstructorParameters<typeof ApiError>[0], status: number) =>
    new ApiError(kind, { status, correlationId: 'cor_fail42', requestId: 'req_fail42' });

  it('says student not found', async () => {
    attemptsSpy.mockRejectedValue(failWith('notFound', 404));
    await open(`${SUPPORT_PATHS.search}?studentId=${STUDENT_ID}`, 'Student not found');
  });

  it('shows access denied with the backend references on a 403', async () => {
    timelineSpy.mockRejectedValue(failWith('forbidden', 403));
    await open(SUPPORT_PATHS.timeline(ATTEMPT_ID));
    expect(await screen.findByRole('heading', { name: /Access denied/ })).toBeInTheDocument();
    expect(screen.getByText('cor_fail42')).toBeInTheDocument();
    expect(screen.getByText('req_fail42')).toBeInTheDocument();
  });

  it('offers a retry when the service is unavailable', async () => {
    const user = userEvent.setup();
    timelineSpy.mockRejectedValueOnce(failWith('server', 503));
    timelineSpy.mockRejectedValueOnce(failWith('server', 503));
    timelineSpy.mockRejectedValueOnce(failWith('server', 503));
    await open(SUPPORT_PATHS.timeline(ATTEMPT_ID));
    await screen.findByText('Service unavailable', {}, { timeout: 15_000 });
    expect(screen.getByText('cor_fail42')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Try again/ }));
    expect(await screen.findByText('Login successful')).toBeInTheDocument();
  });

  it('refuses a malformed attempt ID in the address without a request', async () => {
    await open(SUPPORT_PATHS.timeline('not-a-uuid'), /attempt ID is not valid/i);
    expect(timelineSpy).not.toHaveBeenCalled();
  });
});

describe('timeline', () => {
  it('shows the summary and each event as the server described it', async () => {
    await open(SUPPORT_PATHS.timeline(ATTEMPT_ID), 'Login successful');
    const summary = screen.getByRole('region', { name: 'Attempt summary' });
    expect(within(summary).getAllByText(ATTEMPT_ID).length).toBeGreaterThan(0);
    expect(within(summary).getByText(STUDENT_ID)).toBeInTheDocument();
    expect(screen.getByText('Success')).toBeInTheDocument();
    expect(screen.getByText('Recovered')).toBeInTheDocument();
    expect(screen.getByText('Pending answers synchronized.')).toBeInTheDocument();
    // An event type and status the app does not know are shown, not dropped.
    expect(screen.getByText('Something new')).toBeInTheDocument();
    expect(screen.getByText('Escalated')).toBeInTheDocument();
    expect(screen.getByText('Brand new event')).toBeInTheDocument();
    // Order is the server's.
    const rows = within(screen.getByRole('list', { name: 'Attempt timeline' })).getAllByRole(
      'listitem',
    );
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('Login successful');
    expect(rows[1]).toHaveTextContent('Network reconnected');
    expect(rows[2]).toHaveTextContent('Something new');
  });

  it('shows the correlation and request IDs and copies them', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await open(SUPPORT_PATHS.timeline(ATTEMPT_ID), 'Login successful');
    expect(screen.getByText('cor_abc123')).toBeInTheDocument();
    expect(screen.getByText('req_xyz789')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Copy correlation ID' }));
    expect(writeText).toHaveBeenCalledWith('cor_abc123');
    expect(
      await screen.findByRole('button', { name: 'correlation ID copied' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Copy request ID' }));
    expect(writeText).toHaveBeenCalledWith('req_xyz789');
  });

  it('opens only the https links the server provided, in a new tab', async () => {
    await open(SUPPORT_PATHS.timeline(ATTEMPT_ID), 'Login successful');
    const links = screen.getByRole('list', { name: 'Related links' });
    const dashboard = within(links).getByRole('link', { name: /Dashboard/ });
    expect(dashboard).toHaveAttribute('href', 'https://grafana.example.org/d/attempt');
    expect(dashboard).toHaveAttribute('target', '_blank');
    expect(dashboard).toHaveAttribute('rel', 'noopener noreferrer');
    expect(within(links).queryByRole('link', { name: /Logs/ })).not.toBeInTheDocument();
    expect(within(links).queryByRole('link', { name: /Traces/ })).not.toBeInTheDocument();
  });

  it('says so when the filters match no events', async () => {
    timelineSpy.mockResolvedValue(
      timeline({ items: [], pagination: { page: 1, limit: 50, totalItems: 0, totalPages: 0 } }),
    );
    await open(
      `${SUPPORT_PATHS.timeline(ATTEMPT_ID)}?eventType=LOGIN_FAILED`,
      'No events match these filters',
    );
  });

  it('asks the server for the chosen page and keeps the filters', async () => {
    const user = userEvent.setup();
    await open(
      `${SUPPORT_PATHS.timeline(ATTEMPT_ID)}?eventType=PROCTOR_WARNING`,
      'Login successful',
    );
    expect(screen.getByText(/Page 1 of 3 · 120 events/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => {
      expect(timelineSpy).toHaveBeenCalledWith(
        expect.objectContaining({ page: 2, eventTypes: ['PROCTOR_WARNING'] }),
        expect.anything(),
      );
    });
  });

  it('applies the time range and returns to the first page', async () => {
    const user = userEvent.setup();
    await open(`${SUPPORT_PATHS.timeline(ATTEMPT_ID)}?page=2`, 'Login successful');
    await user.type(screen.getByLabelText('From'), '2026-12-15T09:00');
    await user.type(screen.getByLabelText('To'), '2026-12-15T10:00');
    await user.click(screen.getByRole('button', { name: 'Apply filters' }));
    await waitFor(() => {
      const last = timelineSpy.mock.calls.at(-1)?.[0];
      expect(last?.page).toBe(1);
      expect(last?.from).toBe(new Date('2026-12-15T09:00').toISOString());
      expect(last?.to).toBe(new Date('2026-12-15T10:00').toISOString());
    });
  });

  it('refuses a start time after the end time', async () => {
    const user = userEvent.setup();
    await open(SUPPORT_PATHS.timeline(ATTEMPT_ID), 'Login successful');
    const callsBefore = timelineSpy.mock.calls.length;
    await user.type(screen.getByLabelText('From'), '2026-12-15T11:00');
    await user.type(screen.getByLabelText('To'), '2026-12-15T10:00');
    await user.click(screen.getByRole('button', { name: 'Apply filters' }));
    expect(
      await screen.findByText('The start time must be before the end time.'),
    ).toBeInTheDocument();
    expect(timelineSpy.mock.calls.length).toBe(callsBefore);
  });

  it('never loads more than one page and never writes to browser storage', async () => {
    const local = vi.spyOn(Storage.prototype, 'setItem');
    await open(SUPPORT_PATHS.timeline(ATTEMPT_ID), 'Login successful');
    expect(timelineSpy).toHaveBeenCalledTimes(1);
    expect(timelineSpy.mock.calls[0]?.[0].limit).toBeLessThanOrEqual(200);
    const written = local.mock.calls.map(([key, value]) => `${key}=${value}`).join('\n');
    expect(written).not.toContain('cor_abc123');
    expect(written).not.toContain('Login successful');
    expect(written).not.toContain(STUDENT_ID);
  });
});
