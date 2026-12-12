import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { type Role } from '@/constants/roles';
import { ApiError } from '@/services/api/api-error';
import { messageNotificationService } from '@/services/messaging/messaging-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import {
  type MessageNotification,
  type MessageNotificationOptions,
  type MessageNotificationSummary,
  type MessageSummary,
} from '@/types/messaging';

function summary(overrides: Partial<MessageNotificationSummary> = {}): MessageNotificationSummary {
  return {
    notificationId: 'n-1',
    reference: 'MN-000007',
    eventType: 'PAYMENT_SUCCESS',
    eventLabel: 'Payment successful',
    channel: 'SMS',
    recipientPhone: '******3210',
    templateName: 'Payment receipt',
    templateVersion: 3,
    provider: 'mock',
    providerMessageId: 'msg-1',
    status: 'FAILED',
    createdAt: '2026-12-07T06:00:00.000Z',
    sentAt: null,
    deliveredAt: null,
    retryCount: 2,
    failureReason: 'The number is not reachable.',
    fallback: {
      status: 'SENT',
      emailNotificationId: 'e-1',
      emailReference: 'EN-000042',
      emailStatus: 'DELIVERED',
      detail: null,
    },
    allowedActions: ['RETRY'],
    ...overrides,
  };
}

function detail(overrides: Partial<MessageNotification> = {}): MessageNotification {
  return {
    ...summary(),
    recipientUserId: 'u-9',
    recipientName: 'Asha Rao',
    language: 'en',
    description: 'Receipt for the registration fee',
    sensitive: false,
    referenceModule: 'payments',
    referenceId: 'pay-9',
    queuedAt: '2026-12-07T06:00:00.000Z',
    readAt: null,
    failedAt: '2026-12-07T06:03:00.000Z',
    expiresAt: null,
    attemptCount: 1,
    manualRetryCount: 0,
    nextAttemptAt: null,
    failure: { code: 'UNREACHABLE', reason: 'The number is not reachable.' },
    attempts: [
      {
        attemptNumber: 1,
        outcome: 'FAILED',
        provider: 'mock',
        providerMessageId: null,
        errorCode: 'UNREACHABLE',
        errorMessage: 'The number is not reachable.',
        startedAt: '2026-12-07T06:00:01.000Z',
        finishedAt: '2026-12-07T06:00:02.000Z',
      },
    ],
    statusHistory: [
      {
        fromStatus: null,
        toStatus: 'QUEUED',
        source: 'SYSTEM',
        detail: null,
        occurredAt: '2026-12-07T06:00:00.000Z',
      },
      {
        fromStatus: 'QUEUED',
        toStatus: 'FAILED',
        source: 'SYSTEM',
        detail: null,
        occurredAt: '2026-12-07T06:03:00.000Z',
      },
    ],
    ...overrides,
  };
}

const OPTIONS: MessageNotificationOptions = {
  eventTypes: [{ code: 'PAYMENT_SUCCESS', label: 'Payment successful' }],
  channels: [
    { code: 'SMS', label: 'SMS' },
    { code: 'WHATSAPP', label: 'WhatsApp' },
  ],
  statuses: ['QUEUED', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'EXPIRED', 'REJECTED'],
  providers: ['mock'],
  fallbackStatuses: ['NOT_REQUIRED', 'QUEUED', 'SENT', 'FAILED'],
  timeZone: 'Asia/Kolkata',
  canRetry: true,
};

const METRICS: MessageSummary = {
  range: { from: '2026-11-08', to: '2026-12-07', timeZone: 'Asia/Kolkata' },
  totals: {
    total: 1240,
    smsSent: 900,
    whatsappSent: 310,
    delivered: 1100,
    failed: 42,
    pending: 30,
    successRate: 96.3,
    failureRate: 3.7,
    needsReview: 17,
  },
  byChannel: [
    {
      channel: 'SMS',
      label: 'SMS',
      total: 920,
      sent: 900,
      delivered: 850,
      failed: 30,
      pending: 20,
      successRate: 96.6,
    },
  ],
  byStatus: [
    { status: 'DELIVERED', count: 1100 },
    { status: 'FAILED', count: 42 },
  ],
  daily: [{ date: '2026-12-07', total: 60, delivered: 50, failed: 4, pending: 6 }],
};

const page = <T,>(items: T[]) => ({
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

function signIn(role: Role, permissions: string[]) {
  store.dispatch(
    sessionEstablished({
      id: 'user-1',
      displayName: 'Signed in',
      roles: [role],
      permissions,
      dashboard: role,
    }),
  );
}

describe('SMS and WhatsApp notifications', () => {
  beforeEach(() => {
    queryClient.clear();
    signIn('PORTAL_ADMIN', [
      'portal-admin-dashboard:view',
      'message-notifications:read',
      'message-notifications:retry',
    ]);
    vi.spyOn(messageNotificationService, 'fetchOptions').mockResolvedValue(OPTIONS);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.dispatch(sessionCleared());
  });

  it('shows the dashboard metrics, charts with text alternatives and the delivery table', async () => {
    const metrics = vi.spyOn(messageNotificationService, 'fetchSummary').mockResolvedValue(METRICS);
    const list = vi.spyOn(messageNotificationService, 'fetchNotifications').mockResolvedValue(
      page([
        summary(),
        summary({
          notificationId: 'n-2',
          reference: 'MN-000008',
          status: 'DELIVERED',
          allowedActions: [],
          failureReason: null,
          fallback: {
            status: 'NOT_REQUIRED',
            emailNotificationId: null,
            emailReference: null,
            emailStatus: null,
            detail: null,
          },
        }),
      ]),
    );
    await open('/app/message-notifications?channel=SMS&from=2026-12-01', /SMS & WhatsApp/);

    const cards = await screen.findByRole('region', { name: 'Summary' });
    for (const text of [
      'Total notifications',
      '1,240',
      'SMS sent',
      '900',
      'WhatsApp sent',
      '310',
      'Delivered',
      '1,100',
      'Pending / queued',
      'Success rate',
      '96.3%',
      'Failure rate',
      '3.7%',
      'Needing retry or review',
      '17',
    ]) {
      expect(cards).toHaveTextContent(text);
    }
    expect(metrics).toHaveBeenLastCalledWith(
      expect.objectContaining({ channel: 'SMS', from: '2026-12-01', status: null }),
      expect.anything(),
    );
    expect(screen.getByRole('region', { name: 'Notifications per day' })).toBeVisible();
    expect(screen.getByRole('region', { name: 'By status' })).toHaveTextContent('Delivered');
    expect(screen.getByRole('region', { name: 'By channel' })).toHaveTextContent('SMS');

    const row = (await screen.findByRole('link', { name: 'MN-000007' })).closest('tr');
    if (!row) throw new Error('row missing');
    expect(row).toHaveTextContent('******3210');
    expect(row).toHaveTextContent('Payment receipt');
    expect(row).toHaveTextContent('The number is not reachable.');
    expect(within(row).getByText('Failed')).toBeVisible();
    expect(list).toHaveBeenLastCalledWith(
      expect.objectContaining({ channel: 'SMS', from: '2026-12-01', page: 1 }),
      expect.anything(),
    );
    const delivered = screen.getByRole('link', { name: 'MN-000008' }).closest('tr');
    if (!delivered) throw new Error('row missing');
    expect(within(delivered).getByText('Not required')).toBeVisible();
  });

  it('explains metrics that could not be loaded and offers to try again', async () => {
    vi.spyOn(messageNotificationService, 'fetchSummary').mockRejectedValue(
      new ApiError('validation', { status: 400, code: 'VALIDATION_FAILED' }),
    );
    vi.spyOn(messageNotificationService, 'fetchNotifications').mockResolvedValue(page([]));
    await open('/app/message-notifications', /SMS & WhatsApp/);
    expect(await screen.findByText('The metrics could not be loaded')).toBeVisible();
    expect(screen.getByText(/The date range can cover at most 366 days/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Summary' })).not.toBeInTheDocument();
  });

  it('shows the detail with attempts, timeline and fallback, and retries only after confirmation', async () => {
    vi.spyOn(messageNotificationService, 'fetchNotification').mockResolvedValue(detail());
    const retry = vi
      .spyOn(messageNotificationService, 'retry')
      .mockResolvedValue(detail({ status: 'QUEUED', allowedActions: [], failure: null }));
    const user = userEvent.setup();
    await open('/app/message-notifications/history/n-1', /MN-000007/);

    expect(screen.getByRole('alert')).toHaveTextContent('The number is not reachable.');
    const delivery = screen.getByRole('region', { name: 'Delivery' });
    expect(delivery).toHaveTextContent('Providermock');
    expect(delivery).toHaveTextContent('Retry count2');
    expect(screen.getByRole('region', { name: 'Notification' })).toHaveTextContent(
      'Recipient******3210 · Asha Rao',
    );
    const fallback = screen.getByRole('region', { name: 'Email fallback' });
    expect(within(fallback).getByText('Sent')).toBeVisible();
    expect(within(fallback).getByRole('link', { name: 'EN-000042' })).toHaveAttribute(
      'href',
      '/app/email-notifications/e-1',
    );
    expect(
      within(screen.getByRole('region', { name: 'Delivery attempts' })).getAllByRole('row'),
    ).toHaveLength(2);
    const history = screen.getByRole('region', { name: 'Delivery history' });
    expect(
      within(history)
        .getAllByRole('listitem')
        .map((entry) => entry.firstChild?.textContent),
    ).toEqual([
      'Created as Queued',
      'Delivery attempt 1 failed',
      'Status changed from Queued to Failed',
    ]);

    await user.click(screen.getByRole('button', { name: 'Send again' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Send MN-000007 again?');
    expect(retry).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Send again' }));
    await waitFor(() => {
      expect(retry).toHaveBeenCalledTimes(1);
    });
    expect(retry).toHaveBeenCalledWith('n-1');
    expect(
      await screen.findByText('MN-000007 is queued and will be sent again shortly.'),
    ).toBeVisible();
  });

  it('offers no retry unless the backend lists the action, and none for a one-time password', async () => {
    store.dispatch(sessionCleared());
    signIn('ORGANIZATION_ADMIN', [
      'organization-admin-dashboard:view',
      'message-notifications:read',
    ]);
    const retry = vi.spyOn(messageNotificationService, 'retry');
    vi.spyOn(messageNotificationService, 'fetchNotification').mockResolvedValue(
      detail({
        allowedActions: [],
        sensitive: true,
        eventLabel: 'Login OTP',
        fallback: {
          status: 'NOT_REQUIRED',
          emailNotificationId: null,
          emailReference: null,
          emailStatus: null,
          detail: null,
        },
      }),
    );
    await open('/app/message-notifications/history/n-1', /MN-000007/);

    expect(screen.getByRole('button', { name: 'Refresh status' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Send again' })).not.toBeInTheDocument();
    expect(screen.getByText('Sensitive message')).toBeVisible();
    const fallback = screen.getByRole('region', { name: 'Email fallback' });
    expect(within(fallback).getByText('Not required')).toBeVisible();
    expect(within(fallback).queryByRole('link')).not.toBeInTheDocument();
    expect(retry).not.toHaveBeenCalled();
  });
});
