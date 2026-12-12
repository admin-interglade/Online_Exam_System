import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { ROUTES } from '@/app/routes/paths';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import {
  messageNotificationService,
  studentNotificationService,
} from '@/services/messaging/messaging-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type NotificationPreferences } from '@/types/messaging';

const PREFERENCES: NotificationPreferences = {
  preferences: { sms: true, whatsapp: true, email: true, promotional: false },
  mandatory: [
    {
      code: 'LOGIN_OTP',
      label: 'Login OTP',
      description: 'One-time passwords for signing in.',
    },
    {
      code: 'PASSWORD_RESET',
      label: 'Password reset',
      description: 'Sent when a password reset is requested.',
    },
  ],
  unavailableChannels: ['WHATSAPP'],
  updatedAt: null,
};

async function open(url: string, heading: string) {
  await act(() => router.navigate(url));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  return screen.findByRole('heading', { name: heading, level: 1 });
}

describe('Student notification preferences and history', () => {
  beforeEach(() => {
    queryClient.clear();
    store.dispatch(
      sessionEstablished({
        id: 'student-1',
        displayName: 'Asha Rao',
        roles: ['STUDENT'],
        permissions: [
          'student-dashboard:view',
          'notification-preferences:manage',
          'notification-history:read',
        ],
        dashboard: 'STUDENT',
      }),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.dispatch(sessionCleared());
  });

  it('saves the switches once and shows what the backend returned', async () => {
    vi.spyOn(studentNotificationService, 'fetchPreferences').mockResolvedValue(PREFERENCES);
    const update = vi.spyOn(studentNotificationService, 'updatePreferences').mockResolvedValue({
      ...PREFERENCES,
      // The backend has the last word: it kept promotional messages off.
      preferences: { sms: false, whatsapp: true, email: true, promotional: false },
      updatedAt: '2026-12-07T06:00:00.000Z',
    });
    const user = userEvent.setup();
    await open('/app/student/notification-preferences', 'Notification preferences');

    const sms = screen.getByRole('switch', { name: /^SMS/ });
    expect(sms).toBeChecked();
    expect(screen.getByRole('switch', { name: /^WhatsApp/ })).toBeChecked();
    expect(screen.getByRole('switch', { name: /^Email/ })).toBeChecked();
    expect(screen.getByRole('switch', { name: /^Promotional messages/ })).not.toBeChecked();
    expect(screen.getByText(/does not use this channel at the moment/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save preferences' })).toBeDisabled();

    const always = screen.getByRole('region', { name: 'Always sent' });
    expect(within(always).getAllByRole('listitem')).toHaveLength(2);
    expect(always).toHaveTextContent('Login OTP');
    expect(always).toHaveTextContent('Password reset');
    expect(within(always).queryByRole('switch')).not.toBeInTheDocument();

    await user.click(sms);
    await user.click(screen.getByRole('switch', { name: /^Promotional messages/ }));
    await user.click(screen.getByRole('button', { name: 'Save preferences' }));
    await waitFor(() => {
      expect(update).toHaveBeenCalledTimes(1);
    });
    expect(update).toHaveBeenCalledWith({
      sms: false,
      whatsapp: true,
      email: true,
      promotional: true,
    });
    expect(await screen.findByText('Your notification preferences were updated.')).toBeVisible();
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: /^SMS/ })).not.toBeChecked();
    });
    expect(screen.getByRole('switch', { name: /^Promotional messages/ })).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Save preferences' })).toBeDisabled();
  });

  it('keeps the choices and explains when saving fails', async () => {
    vi.spyOn(studentNotificationService, 'fetchPreferences').mockResolvedValue(PREFERENCES);
    vi.spyOn(studentNotificationService, 'updatePreferences').mockRejectedValue(
      new ApiError('forbidden', { status: 403 }),
    );
    const user = userEvent.setup();
    await open('/app/student/notification-preferences', 'Notification preferences');
    await user.click(screen.getByRole('switch', { name: /^Email/ }));
    await user.click(screen.getByRole('button', { name: 'Save preferences' }));
    expect(await screen.findByText('Preferences not saved')).toBeVisible();
    expect(screen.getByRole('switch', { name: /^Email/ })).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Save preferences' })).toBeEnabled();
  });

  it('lists the student’s own notifications with the filters from the URL', async () => {
    vi.spyOn(studentNotificationService, 'fetchHistoryOptions').mockResolvedValue({
      channels: [
        { code: 'SMS', label: 'SMS' },
        { code: 'WHATSAPP', label: 'WhatsApp' },
        { code: 'EMAIL', label: 'Email' },
      ],
      timeZone: 'Asia/Kolkata',
    });
    const admin = vi.spyOn(messageNotificationService, 'fetchNotifications');
    const history = vi.spyOn(studentNotificationService, 'fetchHistory').mockResolvedValue({
      items: [
        {
          id: 'n-1',
          eventType: 'EXAM_RESULT',
          eventLabel: 'Exam result',
          channel: 'SMS',
          recipient: '******3210',
          status: 'DELIVERED',
          description: 'Your result is ready',
          sentAt: '2026-12-07T06:05:01.000Z',
          createdAt: '2026-12-07T06:00:00.000Z',
        },
        {
          id: 'n-1',
          eventType: 'PAYMENT_SUCCESS',
          eventLabel: 'Payment successful',
          channel: 'EMAIL',
          recipient: 'a***@example.com',
          status: 'BOUNCED',
          description: 'Receipt for the registration fee',
          sentAt: null,
          createdAt: '2026-12-06T06:00:00.000Z',
        },
      ],
      page: { page: 2, pageSize: 10, totalItems: 12, totalPages: 2 },
    });
    await open(
      '/app/student/notification-history?from=2026-12-01&to=2026-12-07&page=2&pageSize=10',
      'Notification history',
    );

    expect(history).toHaveBeenLastCalledWith(
      { channel: null, from: '2026-12-01', to: '2026-12-07', page: 2, pageSize: 10 },
      expect.anything(),
    );
    const table = await screen.findByRole('table');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((header) => header.textContent.trim())
        .filter(Boolean),
    ).toEqual(['Date and time', 'Notification', 'Channel', 'Sent to', 'Status', 'Description']);
    const sms = (await within(table).findByText('Your result is ready')).closest('tr');
    if (!sms) throw new Error('row missing');
    expect(sms).toHaveTextContent('Exam result');
    expect(sms).toHaveTextContent('******3210');
    expect(within(sms).getByText('Delivered')).toBeVisible();
    const email = within(table).getByText('a***@example.com').closest('tr');
    if (!email) throw new Error('row missing');
    expect(within(email).getByText('Bounced')).toBeVisible();
    expect(within(email).getByText('Email')).toBeVisible();
    expect(screen.getByText(/12 notifications match/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeVisible();
    expect(admin).not.toHaveBeenCalled();

    await act(() => router.navigate('/app/message-notifications'));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(ROUTES.UNAUTHORIZED);
    });
    expect(admin).not.toHaveBeenCalled();
  });
});
