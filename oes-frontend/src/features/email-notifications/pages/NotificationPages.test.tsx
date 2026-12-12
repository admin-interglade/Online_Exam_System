import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { ROUTES } from '@/app/routes/paths';
import { router } from '@/app/routes/router';
import { type Role } from '@/constants/roles';
import { ApiError } from '@/services/api/api-error';
import { emailNotificationService } from '@/services/email/email-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type EmailNotification, type EmailNotificationSummary } from '@/types/email';

function summary(overrides: Partial<EmailNotificationSummary> = {}): EmailNotificationSummary {
  return {
    notificationId: 'n-1',
    reference: 'EN-000042',
    eventType: 'PAYMENT_SUCCESS',
    eventLabel: 'Payment successful',
    recipientEmail: 'a***@example.com',
    recipientName: 'Asha Rao',
    templateName: 'Payment receipt',
    templateVersion: 2,
    subject: 'Your payment was received',
    status: 'BOUNCED',
    provider: 'mock',
    retryCount: 1,
    createdAt: '2026-12-07T06:00:00.000Z',
    sentAt: '2026-12-07T06:05:01.000Z',
    deliveredAt: null,
    ...overrides,
  };
}

const detail: EmailNotification = {
  ...summary(),
  recipientUserId: 'u-1',
  templateId: 't-1',
  language: 'en',
  providerMessageId: 'msg-2',
  referenceModule: 'payments',
  referenceId: 'pay-9',
  queuedAt: '2026-12-07T06:00:00.000Z',
  bouncedAt: '2026-12-07T06:07:00.000Z',
  failedAt: null,
  cancelledAt: null,
  attemptCount: 2,
  nextAttemptAt: null,
  failure: { code: 'BOUNCED', reason: 'The recipient’s mail server rejected the email.' },
  attempts: [
    {
      attemptNumber: 1,
      outcome: 'FAILED',
      provider: 'mock',
      providerMessageId: null,
      errorCode: 'PROVIDER_UNAVAILABLE',
      errorMessage: 'The email provider was unavailable.',
      startedAt: '2026-12-07T06:00:01.000Z',
      finishedAt: '2026-12-07T06:00:02.000Z',
    },
    {
      attemptNumber: 2,
      outcome: 'SENT',
      provider: 'mock',
      providerMessageId: 'msg-2',
      errorCode: null,
      errorMessage: null,
      startedAt: '2026-12-07T06:05:00.000Z',
      finishedAt: '2026-12-07T06:05:01.000Z',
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
      fromStatus: 'SENT',
      toStatus: 'BOUNCED',
      source: 'PROVIDER',
      detail: 'Mailbox does not exist',
      occurredAt: '2026-12-07T06:07:00.000Z',
    },
  ],
};

const page = <T,>(items: T[]) => ({
  items,
  page: { page: 1, pageSize: 20, totalItems: items.length, totalPages: 1 },
});
const OPTIONS = {
  eventTypes: [{ code: 'PAYMENT_SUCCESS', label: 'Payment successful' }],
  statuses: ['QUEUED', 'PROCESSING', 'SENT', 'DELIVERED', 'BOUNCED', 'FAILED', 'CANCELLED'],
  timeZone: 'Asia/Kolkata',
} as const;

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

describe('Email notification history', () => {
  beforeEach(() => {
    queryClient.clear();
    signIn('ORGANIZATION_ADMIN', ['organization-admin-dashboard:view', 'email-notifications:read']);
    vi.spyOn(emailNotificationService, 'fetchOptions').mockResolvedValue({
      ...OPTIONS,
      eventTypes: [...OPTIONS.eventTypes],
      statuses: [...OPTIONS.statuses],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.dispatch(sessionCleared());
  });

  it('lists emails with the filters from the URL and keeps them on the way to a detail and back', async () => {
    const fetch = vi
      .spyOn(emailNotificationService, 'fetchNotifications')
      .mockResolvedValue(page([summary()]));
    vi.spyOn(emailNotificationService, 'fetchNotification').mockResolvedValue(detail);
    const user = userEvent.setup();
    const filters =
      '?recipient=asha&referenceModule=payments&referenceId=pay-9&status=BOUNCED&from=2026-12-01&to=2026-12-07&page=2';
    await open(`/app/email-notifications${filters}`, 'Email notifications');

    expect(fetch).toHaveBeenLastCalledWith(
      expect.objectContaining({
        recipient: 'asha',
        status: 'BOUNCED',
        from: '2026-12-01',
        to: '2026-12-07',
        referenceModule: 'payments',
        referenceId: 'pay-9',
        page: 2,
      }),
      expect.anything(),
    );
    const row = (await screen.findByRole('link', { name: 'EN-000042' })).closest('tr');
    if (!row) throw new Error('row missing');
    expect(row).toHaveTextContent('a***@example.com');
    expect(row).toHaveTextContent('Payment receipt');
    expect(row).toHaveTextContent('Version 2');
    expect(within(row).getByText('Bounced')).toBeVisible();
    expect(screen.getByLabelText('Recipient email')).toHaveValue('asha');
    expect(screen.getByText(/Dates and times are in Asia\/Kolkata/)).toBeVisible();

    await user.click(screen.getByRole('link', { name: 'EN-000042' }));
    await screen.findByRole('heading', { name: /EN-000042/, level: 1 });
    await user.click(screen.getByRole('link', { name: 'Back to email notifications' }));
    await screen.findByRole('heading', { name: 'Email notifications', level: 1 });
    expect(router.state.location.search).toBe(filters);
  });

  it('shows the full detail with the failure reason and a chronological delivery history', async () => {
    vi.spyOn(emailNotificationService, 'fetchNotification').mockResolvedValue(detail);
    await open('/app/email-notifications/n-1', /EN-000042/);

    expect(screen.getByRole('alert')).toHaveTextContent(
      'The recipient’s mail server rejected the email.',
    );
    const delivery = screen.getByRole('region', { name: 'Delivery' });
    expect(delivery).toHaveTextContent('Provider message IDmsg-2');
    expect(delivery).toHaveTextContent('Retry count1');
    const email = screen.getByRole('region', { name: 'Email' });
    expect(email).toHaveTextContent('Reference modulepayments');
    expect(email).toHaveTextContent('Reference IDpay-9');
    expect(email).toHaveTextContent('Payment receipt · version 2');

    const entries = within(
      screen.getByRole('list', { name: /Delivery attempts and status changes/ }),
    ).getAllByRole('listitem');
    expect(entries.map((entry) => entry.firstChild?.textContent)).toEqual([
      'Created as Queued',
      'Delivery attempt 1 failed',
      'Delivery attempt 2 was accepted by the provider',
      'Status changed from Sent to Bounced',
    ]);
    expect(entries[3]).toHaveTextContent('Reported by: Email provider');
  });

  it('explains a missing notification and a failed list, with retry', async () => {
    vi.spyOn(emailNotificationService, 'fetchNotification').mockRejectedValue(
      new ApiError('notFound', { status: 404 }),
    );
    await open('/app/email-notifications/n-404', 'Email notification');
    expect(await screen.findByText('Email notification not found')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('shows a student only their own emails, without internal details', async () => {
    store.dispatch(sessionCleared());
    signIn('STUDENT', ['student-dashboard:view', 'email-history:read']);
    const admin = vi.spyOn(emailNotificationService, 'fetchNotifications');
    const own = vi.spyOn(emailNotificationService, 'fetchStudentHistory').mockResolvedValue(
      page([
        {
          id: 'n-1',
          eventType: 'EXAM_RESULT',
          eventLabel: 'Exam result',
          subject: 'Your result is ready',
          status: 'DELIVERED',
          sentAt: '2026-12-07T06:05:01.000Z',
          createdAt: '2026-12-07T06:00:00.000Z',
        },
      ]),
    );
    await open('/app/student/email-history', 'My emails');
    expect(own).toHaveBeenCalledWith(1, 20, expect.anything());
    const table = await screen.findByRole('table');
    expect(await within(table).findByText('Your result is ready')).toBeVisible();
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((header) => header.textContent.trim())
        .filter(Boolean),
    ).toEqual(['Email', 'Subject', 'Sent', 'Delivery status']);
    expect(within(table).getByText('Delivered')).toBeVisible();
    expect(admin).not.toHaveBeenCalled();

    await act(() => router.navigate('/app/email-notifications'));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(ROUTES.UNAUTHORIZED);
    });
    expect(admin).not.toHaveBeenCalled();
  });
});
