import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { ROUTES } from '@/app/routes/paths';
import { router } from '@/app/routes/router';
import { type Role } from '@/constants/roles';
import { adminUserService } from '@/services/admin-users/admin-user-service';
import { ApiError } from '@/services/api/api-error';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type AdminUser } from '@/types/admin-users';

function admin(overrides: Partial<AdminUser> = {}): AdminUser {
  return {
    id: 'adm-1',
    name: 'Priya Nair',
    email: 'priya@example.com',
    mobile: '+919876543210',
    role: 'PORTAL_ADMIN',
    status: 'ACTIVE',
    invitation: null,
    createdAt: '2026-12-01T06:00:00.000Z',
    updatedAt: '2026-12-02T06:00:00.000Z',
    lastLoginAt: null,
    isSelf: false,
    lastActiveOrganizationAdmin: false,
    contactEditable: false,
    allowedActions: ['EDIT', 'CHANGE_ROLE', 'DEACTIVATE', 'RESET_PASSWORD'],
    ...overrides,
  };
}

const page = (items: AdminUser[]) => ({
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

function signIn(roles: Role[], permissions: string[]) {
  store.dispatch(
    sessionEstablished({
      id: 'owner-1',
      displayName: 'Owner',
      roles,
      permissions,
      dashboard: 'ORGANIZATION_ADMIN',
    }),
  );
}

describe('Admin user management', () => {
  beforeEach(() => {
    queryClient.clear();
    signIn(['ORGANIZATION_ADMIN'], ['organization-admin-dashboard:view', 'users:manage']);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.dispatch(sessionCleared());
  });

  it('lists admins with role filter and never offers to deactivate the last Organization Admin', async () => {
    const fetch = vi.spyOn(adminUserService, 'fetchAccounts').mockResolvedValue(
      page([
        admin({
          id: 'owner-1',
          name: 'Owner',
          role: 'ORGANIZATION_ADMIN',
          isSelf: true,
          lastActiveOrganizationAdmin: true,
          allowedActions: ['EDIT', 'RESET_PASSWORD'],
        }),
        admin(),
      ]),
    );
    const user = userEvent.setup();
    await open('/app/organization-admin/admin-users?role=ORGANIZATION_ADMIN', 'Admin users');
    expect(fetch).toHaveBeenLastCalledWith(
      expect.objectContaining({ role: 'ORGANIZATION_ADMIN', status: null }),
      expect.anything(),
    );
    expect(await screen.findByText('Only Organization Admin who can sign in')).toBeVisible();

    const owner = screen.getByRole('link', { name: 'Owner' }).closest('tr');
    if (!owner) throw new Error('row missing');
    await user.click(within(owner).getByRole('button', { name: /actions/i }));
    expect(await screen.findByRole('menuitem', { name: 'Send password reset' })).toBeVisible();
    expect(screen.queryByRole('menuitem', { name: 'Deactivate' })).not.toBeInTheDocument();
  });

  it('shows the last Organization Admin message when the backend refuses a deactivation', async () => {
    vi.spyOn(adminUserService, 'fetchAccounts').mockResolvedValue(
      page([admin({ role: 'ORGANIZATION_ADMIN' })]),
    );
    const deactivate = vi
      .spyOn(adminUserService, 'deactivate')
      .mockRejectedValue(
        new ApiError('conflict', { status: 409, code: 'LAST_ORGANIZATION_ADMIN' }),
      );
    const user = userEvent.setup();
    await open('/app/organization-admin/admin-users', 'Admin users');
    const row = (await screen.findByRole('link', { name: 'Priya Nair' })).closest('tr');
    if (!row) throw new Error('row missing');
    await user.click(within(row).getByRole('button', { name: /actions/i }));
    await user.click(await screen.findByRole('menuitem', { name: 'Deactivate' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Deactivate Priya Nair (Organization Admin)?');
    await user.click(within(dialog).getByRole('button', { name: 'Deactivate account' }));
    expect(deactivate).toHaveBeenCalledWith('adm-1');
    expect(
      await screen.findByText(/must keep at least one Organization Admin who can sign in/),
    ).toBeVisible();
  });

  it('confirms an invitation before sending it and marks a duplicate email', async () => {
    const invite = vi.spyOn(adminUserService, 'invite').mockRejectedValue(
      new ApiError('conflict', {
        status: 409,
        code: 'ACCOUNT_ALREADY_EXISTS',
        fieldErrors: [{ field: 'email', issue: 'An account already uses this email address.' }],
      }),
    );
    const user = userEvent.setup();
    await open('/app/organization-admin/admin-users/new', 'Invite admin');
    await user.type(screen.getByLabelText(/Full name/), 'New Admin');
    await user.type(screen.getByLabelText(/Email address/), 'taken@example.com');
    await user.type(screen.getByLabelText(/Contact number/), '+91 98765 11111');
    await user.click(screen.getByRole('radio', { name: 'Organization Admin' }));
    await user.click(screen.getByRole('button', { name: 'Review invitation' }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Invite New Admin as Organization Admin?');
    expect(invite).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Send invitation' }));

    expect(await screen.findByText('An account already uses this email address.')).toBeVisible();
    expect(screen.getByLabelText(/Email address/)).toHaveValue('taken@example.com');
    expect(invite).toHaveBeenCalledWith({
      name: 'New Admin',
      email: 'taken@example.com',
      mobile: '+91 98765 11111',
      role: 'ORGANIZATION_ADMIN',
    });
  });

  it('locks contact details after acceptance and sends only the role change', async () => {
    vi.spyOn(adminUserService, 'fetchAccount').mockResolvedValue(admin());
    const updateAccount = vi
      .spyOn(adminUserService, 'updateAccount')
      .mockResolvedValue(admin({ role: 'ORGANIZATION_ADMIN' }));
    vi.spyOn(adminUserService, 'fetchHistory').mockResolvedValue({ available: true, entries: [] });
    const user = userEvent.setup();
    await open('/app/organization-admin/admin-users/adm-1/edit', 'Edit Priya Nair');
    expect(screen.getByLabelText(/Email address/)).toBeDisabled();
    await user.click(screen.getByRole('radio', { name: 'Organization Admin' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Change role' }));
    expect(updateAccount).toHaveBeenCalledWith('adm-1', { role: 'ORGANIZATION_ADMIN' });
    expect(await screen.findByText(/is now Organization Admin/)).toBeVisible();
  });

  it('is not reachable for a Portal Admin', async () => {
    store.dispatch(sessionCleared());
    signIn(['PORTAL_ADMIN'], ['portal-admin-dashboard:view', 'schools:manage']);
    const fetch = vi.spyOn(adminUserService, 'fetchAccounts');
    await act(() => router.navigate('/app/organization-admin/admin-users'));
    render(
      <AppProviders>
        <App />
      </AppProviders>,
    );
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(ROUTES.UNAUTHORIZED);
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});
