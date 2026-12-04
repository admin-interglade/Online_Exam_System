import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { http } from '@/services/api/api-client';
import { ApiError } from '@/services/api/api-error';
import { notificationsService } from '@/services/notifications/notifications-service';
import { studentDashboardService } from '@/services/student-dashboard/student-dashboard-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type NotificationPage, type StudentNotification } from '@/types/notifications';

import { safeNotificationLink, uniqueById } from './notification-model';

function notification(
  id: string,
  overrides: Partial<StudentNotification> = {},
): StudentNotification {
  return {
    id,
    title: `Notification ${id}`,
    message: `Message ${id}`,
    category: 'PAYMENT',
    read: false,
    createdAt: '2026-12-03T09:00:00Z',
    link: null,
    ...overrides,
  };
}

const page = (items: StudentNotification[], current = 1, totalPages = 1): NotificationPage => ({
  items,
  page: current,
  totalPages,
});

function signIn(role: 'STUDENT' | 'PORTAL_ADMIN' = 'STUDENT') {
  store.dispatch(
    sessionEstablished({
      id: 'u1',
      displayName: 'Kavya Rao',
      roles: [role],
      permissions:
        role === 'STUDENT'
          ? [
              'student-dashboard:view',
              'students:read',
              'notifications:read',
              'notifications:update',
            ]
          : ['portal-admin-dashboard:view'],
      dashboard: role,
    }),
  );
}

async function renderPortal(path = '/app/student') {
  await act(() => router.navigate(path));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

/** The bell's code is a lazy chunk; allow for a slow first load on a busy test machine. */
const LAZY_TIMEOUT = { timeout: 5_000 };

async function openCentre(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: /^Notifications/ }, LAZY_TIMEOUT));
  return screen.findByRole('dialog', { name: 'Notifications' });
}

describe('Student notifications', () => {
  beforeEach(() => {
    queryClient.clear();
    vi.spyOn(studentDashboardService, 'fetchDashboard').mockRejectedValue(
      new ApiError('notFound', { status: 404 }),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.dispatch(sessionCleared());
  });

  it('shows the backend unread count on the bell, and no number at zero or on failure', async () => {
    signIn();
    const countSpy = vi.spyOn(notificationsService, 'fetchUnreadCount').mockResolvedValue(3);
    await renderPortal();
    expect(
      await screen.findByRole('button', { name: 'Notifications, 3 unread' }, LAZY_TIMEOUT),
    ).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();

    countSpy.mockRejectedValue(new ApiError('server', { status: 500 }));
    await act(() => queryClient.resetQueries({ queryKey: ['student', 'notifications'] }));
    expect(await screen.findByRole('button', { name: 'Notifications' })).toBeInTheDocument();
    expect(screen.queryByText('3')).not.toBeInTheDocument();
  }, 20_000);

  it('is not shown to non-student roles', async () => {
    signIn('PORTAL_ADMIN');
    const countSpy = vi.spyOn(notificationsService, 'fetchUnreadCount').mockResolvedValue(1);
    await renderPortal('/app/portal-admin');
    expect(
      await screen.findByRole('heading', { name: 'Portal admin dashboard' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Notifications/ })).not.toBeInTheDocument();
    expect(countSpy).not.toHaveBeenCalled();
  });

  it('loads the list with page and limit, and passes category and unread filters', async () => {
    signIn();
    vi.spyOn(notificationsService, 'fetchUnreadCount').mockResolvedValue(1);
    const get = vi.spyOn(http, 'get');
    const fetchPage = vi
      .spyOn(notificationsService, 'fetchPage')
      .mockResolvedValue(page([notification('n1')]));
    const user = userEvent.setup();
    await renderPortal();
    const centre = await openCentre(user);
    expect(await within(centre).findByText('Notification n1')).toBeInTheDocument();
    expect(fetchPage).toHaveBeenLastCalledWith(
      { category: null, unreadOnly: false },
      1,
      expect.anything(),
    );

    await user.click(within(centre).getByRole('combobox', { name: 'Category' }));
    await user.click(within(centre).getByRole('option', { name: 'Results' }));
    await user.click(within(centre).getByLabelText('Unread only'));
    expect(fetchPage).toHaveBeenLastCalledWith(
      { category: 'RESULT', unreadOnly: true },
      1,
      expect.anything(),
    );
    expect(get).not.toHaveBeenCalledWith(expect.stringContaining('u1'), expect.anything());
  });

  it('sends the documented query parameters to the API', async () => {
    const get = vi.spyOn(http, 'get').mockResolvedValue({
      data: [],
      meta: { pagination: { page: 2, pageSize: 20, totalItems: 20, totalPages: 2 } },
    });
    await notificationsService.fetchPage({ category: 'PAYMENT', unreadOnly: true }, 2);
    expect(get).toHaveBeenCalledWith('/student/notifications', {
      params: { page: 2, limit: 20, category: 'PAYMENT', unreadOnly: true },
      signal: undefined,
    });
  });

  it('loads more pages without duplicating notifications', async () => {
    signIn();
    vi.spyOn(notificationsService, 'fetchUnreadCount').mockResolvedValue(2);
    vi.spyOn(notificationsService, 'fetchPage')
      .mockResolvedValueOnce(page([notification('n1'), notification('n2')], 1, 2))
      .mockResolvedValueOnce(page([notification('n2'), notification('n3')], 2, 2));
    const user = userEvent.setup();
    await renderPortal();
    const centre = await openCentre(user);
    await within(centre).findByText('Notification n1');
    await user.click(within(centre).getByRole('button', { name: 'Load more' }));
    expect(await within(centre).findByText('Notification n3')).toBeInTheDocument();
    expect(within(centre).getAllByText('Notification n2')).toHaveLength(1);
    expect(within(centre).queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('marks one notification read after the backend confirms, using its unread count', async () => {
    signIn();
    vi.spyOn(notificationsService, 'fetchUnreadCount').mockResolvedValue(2);
    vi.spyOn(notificationsService, 'fetchPage').mockResolvedValue(
      page([notification('n1'), notification('n2', { read: true })]),
    );
    const markRead = vi
      .spyOn(notificationsService, 'markRead')
      .mockResolvedValue({ unreadCount: 1 });
    const user = userEvent.setup();
    await renderPortal();
    const centre = await openCentre(user);
    await within(centre).findByText('Notification n1');
    // An already-read item offers no "Mark as read", so it can never be counted twice.
    expect(
      within(centre).queryByRole('button', { name: 'Mark as read: Notification n2' }),
    ).toBeNull();

    await user.click(within(centre).getByRole('button', { name: 'Mark as read: Notification n1' }));
    expect(markRead).toHaveBeenCalledWith('n1');
    expect(await within(centre).findByText('1 unread')).toBeInTheDocument();
    expect(within(centre).queryByText('Unread')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Notifications, 1 unread' })).toBeInTheDocument();
  });

  it('keeps the item unread and explains when marking read fails', async () => {
    signIn();
    vi.spyOn(notificationsService, 'fetchUnreadCount').mockResolvedValue(1);
    vi.spyOn(notificationsService, 'fetchPage').mockResolvedValue(page([notification('n1')]));
    vi.spyOn(notificationsService, 'markRead').mockRejectedValue(
      new ApiError('server', { status: 500 }),
    );
    const user = userEvent.setup();
    await renderPortal();
    const centre = await openCentre(user);
    await user.click(
      await within(centre).findByRole('button', { name: 'Mark as read: Notification n1' }),
    );
    expect(await within(centre).findByText(/Nothing was changed/)).toBeInTheDocument();
    expect(within(centre).getByText('Unread')).toBeInTheDocument();
  });

  it('marks all read and shows zero unread', async () => {
    signIn();
    vi.spyOn(notificationsService, 'fetchUnreadCount').mockResolvedValue(2);
    vi.spyOn(notificationsService, 'fetchPage').mockResolvedValue(
      page([notification('n1'), notification('n2')]),
    );
    const markAll = vi
      .spyOn(notificationsService, 'markAllRead')
      .mockResolvedValue({ unreadCount: 0 });
    const user = userEvent.setup();
    await renderPortal();
    const centre = await openCentre(user);
    await within(centre).findByText('Notification n1');
    await user.click(within(centre).getByRole('button', { name: 'Mark all as read' }));
    expect(await within(centre).findByText('No unread notifications')).toBeInTheDocument();
    expect(within(centre).queryAllByText('Unread')).toHaveLength(0);
    expect(within(centre).getByRole('button', { name: 'Mark all as read' })).toBeDisabled();
    expect(markAll).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Notifications' })).toBeInTheDocument();
  });

  it('opens only safe in-app links, marking the notification read', async () => {
    signIn();
    vi.spyOn(notificationsService, 'fetchUnreadCount').mockResolvedValue(3);
    vi.spyOn(notificationsService, 'fetchPage').mockResolvedValue(
      page([
        notification('ok', { link: '/app/student/profile' }),
        notification('external', { link: 'https://evil.example/phish' }),
        notification('unknown', { link: '/app/no-such-screen' }),
      ]),
    );
    const markRead = vi
      .spyOn(notificationsService, 'markRead')
      .mockResolvedValue({ unreadCount: 2 });
    const user = userEvent.setup();
    await renderPortal();
    const centre = await openCentre(user);
    await within(centre).findByText('Notification ok');
    expect(
      within(centre).queryByRole('button', { name: 'Open: Notification external' }),
    ).toBeNull();
    expect(within(centre).queryByRole('button', { name: 'Open: Notification unknown' })).toBeNull();

    await user.click(within(centre).getByRole('button', { name: 'Open: Notification ok' }));
    expect(markRead).toHaveBeenCalledWith('ok');
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/app/student/profile');
    });
  });

  it('shows empty, filtered-empty and error-with-retry states', async () => {
    signIn();
    vi.spyOn(notificationsService, 'fetchUnreadCount').mockResolvedValue(0);
    const fetchPage = vi
      .spyOn(notificationsService, 'fetchPage')
      .mockRejectedValueOnce(new ApiError('server', { status: 500 }))
      .mockResolvedValue(page([]));
    queryClient.setDefaultOptions({ queries: { retry: false } });
    const user = userEvent.setup();
    await renderPortal();
    const centre = await openCentre(user);
    expect(
      await within(centre).findByText("We couldn't load your notifications"),
    ).toBeInTheDocument();
    await user.click(within(centre).getByRole('button', { name: 'Try again' }));
    expect(await within(centre).findByText('No notifications yet')).toBeInTheDocument();
    await user.click(within(centre).getByLabelText('Unread only'));
    expect(await within(centre).findByText('No matching notifications')).toBeInTheDocument();
    expect(fetchPage).toHaveBeenCalledTimes(3);
    queryClient.setDefaultOptions({ queries: { retry: undefined } });
  });
  it('hides the bell without notifications:read and read actions without notifications:update', async () => {
    store.dispatch(
      sessionEstablished({
        id: 'u1',
        displayName: 'Kavya Rao',
        roles: ['STUDENT'],
        permissions: ['student-dashboard:view'],
        dashboard: 'STUDENT',
      }),
    );
    const count = vi.spyOn(notificationsService, 'fetchUnreadCount').mockResolvedValue(1);
    await renderPortal();
    expect(
      await screen.findByRole('heading', { name: /Welcome back, Kavya!/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Notifications/ })).not.toBeInTheDocument();
    expect(count).not.toHaveBeenCalled();
    store.dispatch(sessionCleared());

    store.dispatch(
      sessionEstablished({
        id: 'u1',
        displayName: 'Kavya Rao',
        roles: ['STUDENT'],
        permissions: ['student-dashboard:view', 'notifications:read'],
        dashboard: 'STUDENT',
      }),
    );
    vi.spyOn(notificationsService, 'fetchPage').mockResolvedValue(page([notification('n1')]));
    const user = userEvent.setup();
    const centre = await openCentre(user);
    expect(await within(centre).findByText('Notification n1')).toBeInTheDocument();
    expect(within(centre).queryByRole('button', { name: /Mark as read/ })).toBeNull();
    expect(within(centre).queryByRole('button', { name: 'Mark all as read' })).toBeNull();
  }, 20_000);
});

describe('notification model', () => {
  it('accepts only same-app paths that match a known route', () => {
    const known = (path: string) => path === '/app/student';
    expect(safeNotificationLink('/app/student?tab=1', known)).toBe('/app/student?tab=1');
    expect(safeNotificationLink('/app/unknown', known)).toBeNull();
    expect(safeNotificationLink('https://evil.example', known)).toBeNull();
    expect(safeNotificationLink('//evil.example/app/student', known)).toBeNull();
    expect(safeNotificationLink('/\\evil.example', known)).toBeNull();
    expect(safeNotificationLink('javascript:alert(1)', known)).toBeNull();
    expect(safeNotificationLink(null, known)).toBeNull();
  });

  it('removes duplicates while keeping backend order', () => {
    expect(
      uniqueById([notification('b'), notification('a'), notification('b')]).map((item) => item.id),
    ).toEqual(['b', 'a']);
  });
});
