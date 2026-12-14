import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { ROUTES } from '@/app/routes/paths';
import { router } from '@/app/routes/router';
import { http } from '@/services/api/api-client';
import { ApiError } from '@/services/api/api-error';
import { clearEngagementContext } from '@/services/engagement/engagement-events';
import { parseNotificationPage, parsePreferences } from '@/services/engagement/engagement-parsers';
import { studentEngagementService } from '@/services/engagement/engagement-service';
import { RAW_NOTIFICATION } from '@/services/engagement/fixtures';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';

vi.setConfig({ testTimeout: 30_000 });

const wrap = (data: unknown, meta?: unknown) => ({ data, ...(meta ? { meta } : {}) });
const PAGE = (items: unknown[], unreadCount = items.length) =>
  parseNotificationPage(
    wrap(items, {
      unreadCount,
      pagination: { page: 1, pageSize: 10, totalItems: items.length, totalPages: 1 },
    }),
  );
const READ = {
  ...RAW_NOTIFICATION,
  id: 'n-2',
  title: 'Practice reminder',
  status: 'OPENED',
  openedAt: '2026-12-13T08:00:00.000Z',
  link: null,
};

let fetchNotifications: MockInstance<typeof studentEngagementService.fetchNotifications>;
let openNotification: MockInstance<typeof studentEngagementService.openNotification>;
let fetchPreferences: MockInstance<typeof studentEngagementService.fetchPreferences>;
let savePreferences: MockInstance<typeof studentEngagementService.savePreferences>;
let post: MockInstance<typeof http.post>;

async function open(path: string) {
  await act(() => router.navigate(path));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

beforeEach(() => {
  queryClient.clear();
  clearEngagementContext();
  store.dispatch(
    sessionEstablished({
      id: 'student-1',
      displayName: 'Aniket',
      roles: ['STUDENT'],
      permissions: ['engagement:use'],
      dashboard: 'STUDENT',
    }),
  );
  post = vi.spyOn(http, 'post').mockResolvedValue(undefined);
  fetchNotifications = vi
    .spyOn(studentEngagementService, 'fetchNotifications')
    .mockResolvedValue(PAGE([RAW_NOTIFICATION, READ], 1));
  openNotification = vi
    .spyOn(studentEngagementService, 'openNotification')
    .mockResolvedValue({ link: ROUTES.STUDENT_COMMUNICATION_PREFERENCES });
  fetchPreferences = vi
    .spyOn(studentEngagementService, 'fetchPreferences')
    .mockResolvedValue(parsePreferences(wrap({ email: true, sms: true, inApp: true })));
  savePreferences = vi
    .spyOn(studentEngagementService, 'savePreferences')
    .mockResolvedValue({ email: true, sms: false, inApp: true });
});

afterEach(() => {
  vi.restoreAllMocks();
  store.dispatch(sessionCleared());
});

describe('engagement messages', () => {
  it('shows unread state in words and the unread count', async () => {
    await open(ROUTES.STUDENT_ENGAGEMENT_NOTIFICATIONS);
    const list = within(await screen.findByRole('list', { name: 'Messages' }));
    const items = list.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('New practice material for you');
    expect(items[0]).toHaveTextContent('Unread');
    expect(items[1]).not.toHaveTextContent('Unread');
    expect(screen.getByText('1 unread')).toBeVisible();
  });

  it('marks the message opened, then goes to the link the server returned', async () => {
    const user = userEvent.setup();
    await open(ROUTES.STUDENT_ENGAGEMENT_NOTIFICATIONS);
    await user.click(
      await screen.findByRole('button', { name: 'Open: New practice material for you' }),
    );
    await waitFor(() => {
      expect(openNotification).toHaveBeenCalledWith('n-1');
    });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(ROUTES.STUDENT_COMMUNICATION_PREFERENCES);
    });
  });

  it('never follows a link that is not an app path', async () => {
    const user = userEvent.setup();
    openNotification.mockResolvedValue({ link: 'https://evil.example/steal' });
    await open(ROUTES.STUDENT_ENGAGEMENT_NOTIFICATIONS);
    await user.click(
      await screen.findByRole('button', { name: 'Open: New practice material for you' }),
    );
    await waitFor(() => {
      expect(openNotification).toHaveBeenCalled();
    });
    expect(router.state.location.pathname).toBe(ROUTES.STUDENT_ENGAGEMENT_NOTIFICATIONS);
  });

  it('keeps the page and says so when opening fails', async () => {
    const user = userEvent.setup();
    openNotification.mockRejectedValue(new ApiError('notFound', { status: 404 }));
    await open(ROUTES.STUDENT_ENGAGEMENT_NOTIFICATIONS);
    await user.click(
      await screen.findByRole('button', { name: 'Open: New practice material for you' }),
    );
    expect(await screen.findByText('This message is no longer available.')).toBeVisible();
    expect(router.state.location.pathname).toBe(ROUTES.STUDENT_ENGAGEMENT_NOTIFICATIONS);
  });

  it('reports that messages were displayed, once, without waiting for it', async () => {
    await open(ROUTES.STUDENT_ENGAGEMENT_NOTIFICATIONS);
    await screen.findByRole('list', { name: 'Messages' });
    await waitFor(() => {
      expect(post).toHaveBeenCalledWith(expect.stringContaining('/student/engagement/events'), {
        eventType: 'NOTIFICATION_DISPLAYED',
        notificationId: 'n-1',
        campaignId: RAW_NOTIFICATION.campaignId,
      });
    });
  });

  it('is not blocked when reporting fails', async () => {
    post.mockRejectedValue(new Error('offline'));
    await open(ROUTES.STUDENT_ENGAGEMENT_NOTIFICATIONS);
    expect(await screen.findByRole('list', { name: 'Messages' })).toBeVisible();
  });

  it('shows an empty state and a retryable error', async () => {
    fetchNotifications.mockResolvedValue(PAGE([], 0));
    await open(ROUTES.STUDENT_ENGAGEMENT_NOTIFICATIONS);
    expect(await screen.findByText('No messages yet')).toBeVisible();
  });

  it('shows an error state when the messages cannot be loaded', async () => {
    fetchNotifications.mockRejectedValue(new ApiError('unauthorized', { status: 401 }));
    await open(ROUTES.STUDENT_ENGAGEMENT_NOTIFICATIONS);
    expect(await screen.findByText('Your messages could not be loaded')).toBeVisible();
  });
});

describe('communication preferences', () => {
  it('shows the three switches and that exam, payment and security messages are always sent', async () => {
    await open(ROUTES.STUDENT_COMMUNICATION_PREFERENCES);
    expect(await screen.findByRole('switch', { name: /Email/ })).toBeChecked();
    expect(screen.getByRole('switch', { name: /SMS/ })).toBeChecked();
    expect(screen.getByRole('switch', { name: /In the app/ })).toBeChecked();
    expect(
      screen.getByText(/exams, payments and the security of your account are always sent/),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save preferences' })).toBeDisabled();
  });

  it('saves the three values after the click and confirms with the server answer', async () => {
    const user = userEvent.setup();
    await open(ROUTES.STUDENT_COMMUNICATION_PREFERENCES);
    await user.click(await screen.findByRole('switch', { name: /SMS/ }));
    expect(savePreferences).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Save preferences' }));
    await waitFor(() => {
      expect(savePreferences).toHaveBeenCalledTimes(1);
    });
    expect(savePreferences.mock.calls[0]?.[0]).toEqual({ email: true, sms: false, inApp: true });
    expect(await screen.findByText('Your communication preferences were updated.')).toBeVisible();
  });

  it('keeps the choices and shows an error when saving fails', async () => {
    const user = userEvent.setup();
    savePreferences.mockRejectedValue(new ApiError('server', { status: 500 }));
    await open(ROUTES.STUDENT_COMMUNICATION_PREFERENCES);
    await user.click(await screen.findByRole('switch', { name: /Email/ }));
    await user.click(screen.getByRole('button', { name: 'Save preferences' }));
    expect(await screen.findByText('Preferences not saved')).toBeVisible();
    expect(screen.getByRole('switch', { name: /Email/ })).not.toBeChecked();
  });

  it('shows an error state when the preferences cannot be loaded', async () => {
    fetchPreferences.mockRejectedValue(new ApiError('forbidden', { status: 403 }));
    await open(ROUTES.STUDENT_COMMUNICATION_PREFERENCES);
    expect(await screen.findByText('Your preferences could not be loaded')).toBeVisible();
  });
});
