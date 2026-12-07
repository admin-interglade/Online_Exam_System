import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { broadcastService } from '@/services/broadcasts/broadcast-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import {
  type AudiencePreview,
  type Broadcast,
  type BroadcastStatistics,
  type ReminderSettings,
  type TargetOptions,
} from '@/types/broadcasts';

const OPTIONS: TargetOptions = {
  targetTypes: [
    { code: 'ALL', label: 'All students' },
    { code: 'SCHOOL', label: 'Selected schools' },
  ],
  channels: [
    { code: 'EMAIL', label: 'Email' },
    { code: 'SMS', label: 'SMS' },
    { code: 'IN_APP', label: 'In-app' },
  ],
  schools: [{ id: 's-1', name: 'Green Valley School' }],
  categories: [],
  examLevels: [],
  timeZone: 'Asia/Kolkata',
  limits: { title: 200, message: 2000 },
};

function broadcast(overrides: Partial<Broadcast> = {}): Broadcast {
  return {
    broadcastId: 'b-1',
    reference: 'BRD-0001',
    title: 'Exam centre change',
    targetType: 'ALL',
    targetTypeLabel: 'All students',
    channels: ['EMAIL', 'IN_APP'],
    sendMode: 'SCHEDULED',
    scheduledAt: '2027-01-10T04:30:00.000Z',
    status: 'SCHEDULED',
    totalRecipients: 120,
    sentCount: 0,
    deliveredCount: 0,
    failedCount: 0,
    pendingCount: 0,
    createdAt: '2026-12-01T06:00:00.000Z',
    createdBy: 'Priya Nair',
    allowedActions: ['EDIT', 'CANCEL'],
    message: 'The centre has moved.',
    targets: { schools: [], categories: [], examLevels: [] },
    timeZone: 'Asia/Kolkata',
    scheduledDate: '2027-01-10',
    scheduledTime: '10:00',
    startedAt: null,
    completedAt: null,
    cancelledAt: null,
    cancelledBy: null,
    failureReason: null,
    updatedAt: '2026-12-01T06:00:00.000Z',
    ...overrides,
  };
}

const PREVIEW: AudiencePreview = {
  totalEligible: 120,
  channels: [
    { channel: 'EMAIL', label: 'Email', eligible: 118, ready: true, issue: null },
    { channel: 'IN_APP', label: 'In-app', eligible: 120, ready: true, issue: null },
  ],
  generatedAt: '2026-12-07T06:00:00.000Z',
};

const STATISTICS: BroadcastStatistics = {
  broadcastId: 'b-1',
  status: 'COMPLETED',
  channels: ['EMAIL', 'IN_APP'],
  totalRecipients: 120,
  recipientsResolved: true,
  totals: {
    total: 240,
    successful: 230,
    delivered: 200,
    failed: 6,
    pending: 4,
    deliveryRate: 95.8,
    failureRate: 2.5,
  },
  email: { total: 120, queued: 4, sent: 110, delivered: 100, failed: 6, skipped: 2 },
  sms: null,
  inApp: { created: 120, read: 40, unread: 80 },
  generatedAt: '2026-12-07T06:00:00.000Z',
};

const REMINDERS: ReminderSettings = {
  enabled: true,
  intervalsHours: [72, 24],
  channels: ['EMAIL'],
  availableChannels: OPTIONS.channels,
  limits: { maxIntervals: 5, minHours: 1, maxHours: 720 },
  updatedAt: null,
  updatedBy: null,
};

const page = <TItem,>(items: TItem[]) => ({
  items,
  page: { page: 1, pageSize: 20, totalItems: items.length, totalPages: 1 },
});

async function open(url: string, heading: string | RegExp) {
  await act(() => router.navigate(url));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  return screen.findByRole('heading', { name: heading, level: 1 });
}

function signIn(permissions: string[]) {
  store.dispatch(
    sessionEstablished({
      id: 'u-1',
      displayName: 'Priya Nair',
      roles: ['PORTAL_ADMIN'],
      permissions,
      dashboard: 'PORTAL_ADMIN',
    }),
  );
}

describe('Broadcast announcements', () => {
  beforeEach(() => {
    queryClient.clear();
    signIn(['portal-admin-dashboard:view', 'broadcasts:read', 'broadcasts:manage']);
    vi.spyOn(broadcastService, 'fetchTargetOptions').mockResolvedValue(OPTIONS);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.dispatch(sessionCleared());
  });

  it('lists broadcasts with the URL filters and cancels a scheduled one after confirmation', async () => {
    const fetch = vi.spyOn(broadcastService, 'fetchBroadcasts').mockResolvedValue(
      page([
        broadcast(),
        broadcast({
          broadcastId: 'b-2',
          title: 'Results day',
          status: 'COMPLETED',
          allowedActions: [],
        }),
      ]),
    );
    const cancel = vi
      .spyOn(broadcastService, 'cancelBroadcast')
      .mockResolvedValue(broadcast({ status: 'CANCELLED', allowedActions: [] }));
    const user = userEvent.setup();
    await open('/app/broadcasts?status=SCHEDULED&channel=EMAIL', 'Broadcast announcements');
    expect(fetch).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'SCHEDULED', channel: 'EMAIL' }),
      expect.anything(),
    );

    const done = (await screen.findByRole('link', { name: 'Results day' })).closest('tr');
    if (!done) throw new Error('row missing');
    await user.click(within(done).getByRole('button', { name: /actions/i }));
    expect(screen.getByRole('menuitem', { name: 'View delivery statistics' })).toBeVisible();
    expect(screen.queryByRole('menuitem', { name: 'Cancel broadcast' })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');

    const row = screen.getByRole('link', { name: 'Exam centre change' }).closest('tr');
    if (!row) throw new Error('row missing');
    await user.click(within(row).getByRole('button', { name: /actions/i }));
    await user.click(screen.getByRole('menuitem', { name: 'Cancel broadcast' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/only before processing starts/);
    expect(cancel).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel broadcast' }));
    await waitFor(() => {
      expect(cancel).toHaveBeenCalledWith('b-1');
    });
  });

  it('hides creating and changing from an administrator who can only read', async () => {
    signIn(['portal-admin-dashboard:view', 'broadcasts:read']);
    vi.spyOn(broadcastService, 'fetchBroadcasts').mockResolvedValue(page([broadcast()]));
    await open('/app/broadcasts', 'Broadcast announcements');
    await screen.findByRole('link', { name: 'Exam centre change' });
    expect(screen.queryByRole('button', { name: 'New broadcast' })).not.toBeInTheDocument();
  });

  it('sends only after an audience preview and a confirmation, once', async () => {
    const preview = vi.spyOn(broadcastService, 'previewAudience').mockResolvedValue(PREVIEW);
    const create = vi
      .spyOn(broadcastService, 'createBroadcast')
      .mockResolvedValue(broadcast({ status: 'PROCESSING', sendMode: 'IMMEDIATE' }));
    vi.spyOn(broadcastService, 'fetchBroadcast').mockResolvedValue(
      broadcast({ status: 'PROCESSING', sendMode: 'IMMEDIATE', allowedActions: [] }),
    );
    const user = userEvent.setup();
    await open('/app/broadcasts/new', 'New broadcast');

    const send = screen.getByRole('button', { name: 'Send now' });
    expect(send).toBeDisabled();
    await user.type(screen.getByRole('textbox', { name: /Title/ }), 'Exam centre change');
    await user.type(screen.getByRole('textbox', { name: /Message/ }), 'The centre has moved.');
    await user.click(screen.getByRole('combobox', { name: /Target audience/ }));
    await user.click(await screen.findByRole('option', { name: 'All students' }));
    await user.click(screen.getByRole('checkbox', { name: 'Email' }));

    await user.click(screen.getByRole('button', { name: 'Preview audience' }));
    const panel = screen.getByRole('region', { name: 'Audience preview' });
    expect(await within(panel).findByText('120')).toBeVisible();
    expect(preview).toHaveBeenCalledWith(
      expect.objectContaining({ targetType: 'ALL', channels: ['EMAIL'] }),
    );
    // Only counts reach the page.
    expect(panel).toHaveTextContent('118 students');
    expect(send).toBeEnabled();

    // Changing the channels makes the preview stale: sending is blocked until it is repeated.
    await user.click(screen.getByRole('checkbox', { name: 'In-app' }));
    expect(send).toBeDisabled();
    expect(within(panel).getByText(/Preview the audience again before sending/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Preview audience again' }));
    await waitFor(() => {
      expect(send).toBeEnabled();
    });

    await user.click(send);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Exam centre change');
    expect(dialog).toHaveTextContent('All students');
    expect(dialog).toHaveTextContent('120 students');
    expect(create).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Send now' }));
    await screen.findByRole('heading', { name: 'Exam centre change', level: 1 });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Exam centre change',
        targetType: 'ALL',
        channels: ['EMAIL', 'IN_APP'],
        sendMode: 'IMMEDIATE',
        clientRequestId: expect.any(String) as string,
      }),
    );
  });

  it('keeps the input and shows the server error when a broadcast is refused', async () => {
    vi.spyOn(broadcastService, 'previewAudience').mockResolvedValue(PREVIEW);
    vi.spyOn(broadcastService, 'createBroadcast').mockRejectedValue(
      new ApiError('validation', {
        status: 400,
        code: 'VALIDATION_FAILED',
        fieldErrors: [{ field: 'title', issue: 'Title is not allowed' }],
      }),
    );
    const user = userEvent.setup();
    await open('/app/broadcasts/new', 'New broadcast');
    await user.type(screen.getByRole('textbox', { name: /Title/ }), 'Exam centre change');
    await user.type(screen.getByRole('textbox', { name: /Message/ }), 'The centre has moved.');
    await user.click(screen.getByRole('combobox', { name: /Target audience/ }));
    await user.click(await screen.findByRole('option', { name: 'All students' }));
    await user.click(screen.getByRole('checkbox', { name: 'Email' }));
    await user.click(screen.getByRole('button', { name: 'Preview audience' }));
    const send = screen.getByRole('button', { name: 'Send now' });
    await waitFor(() => {
      expect(send).toBeEnabled();
    });
    await user.click(send);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Send now' }));
    expect(await screen.findByText('Not sent')).toBeVisible();
    expect(screen.getByRole('textbox', { name: /Title/ })).toHaveValue('Exam centre change');
  });

  it('shows the details, the statistics and the failed deliveries of a broadcast', async () => {
    vi.spyOn(broadcastService, 'fetchBroadcast').mockResolvedValue(
      broadcast({ status: 'COMPLETED', allowedActions: [], sentCount: 230, failedCount: 6 }),
    );
    vi.spyOn(broadcastService, 'fetchStatistics').mockResolvedValue(STATISTICS);
    const failed = vi.spyOn(broadcastService, 'fetchFailedDeliveries').mockResolvedValue(
      page([
        {
          id: 'f-1',
          studentName: 'Asha Rao',
          channel: 'EMAIL' as const,
          recipient: 'a***@example.com',
          state: 'FAILED' as const,
          reason: 'Mailbox unavailable',
          notificationStatus: 'FAILED',
          retryCount: 3,
          emailNotificationId: 'e-1',
          messageNotificationId: null,
          createdAt: '2026-12-07T06:00:00.000Z',
        },
      ]),
    );
    const user = userEvent.setup();
    await open('/app/broadcasts/b-1', 'Exam centre change');
    expect(screen.getByText('The centre has moved.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel broadcast' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Delivery statistics' }));
    expect(await screen.findByText('95.8%')).toBeVisible();
    await user.click(screen.getByRole('tab', { name: 'Failed deliveries' }));
    expect(await screen.findByText('Mailbox unavailable')).toBeVisible();
    expect(screen.getByText('a***@example.com')).toBeVisible();
    expect(failed).toHaveBeenCalledWith('b-1', expect.anything(), expect.anything());
  });

  it('validates and saves the exam reminder intervals', async () => {
    vi.spyOn(broadcastService, 'fetchReminderSettings').mockResolvedValue(REMINDERS);
    const save = vi
      .spyOn(broadcastService, 'updateReminderSettings')
      .mockResolvedValue({ ...REMINDERS, intervalsHours: [72, 24, 2] });
    const user = userEvent.setup();
    await open('/app/broadcasts/exam-reminders', 'Exam reminders');
    const submit = screen.getByRole('button', { name: 'Save settings' });
    expect(submit).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Add interval' }));
    await user.type(screen.getByRole('textbox', { name: /Interval 3/ }), '24');
    await user.click(submit);
    expect(await screen.findByText('This interval is already in the list.')).toBeVisible();
    expect(save).not.toHaveBeenCalled();
    await user.clear(screen.getByRole('textbox', { name: /Interval 3/ }));
    await user.type(screen.getByRole('textbox', { name: /Interval 3/ }), '2');
    await user.click(submit);
    await waitFor(() => {
      expect(save).toHaveBeenCalledWith({
        enabled: true,
        intervalsHours: [72, 24, 2],
        channels: ['EMAIL'],
      });
    });
  });
});
