import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { schoolAdminService } from '@/services/school-admins/school-admin-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type SchoolAdminAccount } from '@/types/school-admins';
import { type School } from '@/types/schools';

const SCHOOL: School = {
  id: '00000000-0000-4000-8000-000000000001',
  code: 'SCH-ABC234',
  name: 'Green Valley School',
  board: 'CBSE',
  address: null,
  city: 'Mysuru',
  state: 'Karnataka',
  contactPerson: null,
  email: null,
  phone: null,
  logo: null,
  grades: [1],
  status: 'ACTIVE',
  createdAt: '2026-12-03T06:00:00.000Z',
  updatedAt: '2026-12-03T06:00:00.000Z',
};

function account(overrides: Partial<SchoolAdminAccount> = {}): SchoolAdminAccount {
  return {
    id: 'acc-1',
    name: 'Asha Rao',
    email: 'asha@greenvalley.example',
    mobile: '+919876543210',
    username: null,
    school: { id: SCHOOL.id, name: SCHOOL.name, code: SCHOOL.code, status: 'ACTIVE' },
    status: 'ACTIVE',
    access: 'CAN_SIGN_IN',
    invitation: null,
    createdAt: '2026-12-01T06:00:00.000Z',
    updatedAt: '2026-12-02T06:00:00.000Z',
    lastLoginAt: null,
    allowedActions: ['EDIT', 'DEACTIVATE', 'RESET_PASSWORD'],
    ...overrides,
  };
}

const page = (items: SchoolAdminAccount[]) => ({
  items,
  page: { page: 1, pageSize: 20, totalItems: items.length, totalPages: 1 },
});

async function open(url: string, heading: string) {
  await act(() => router.navigate(url));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  return screen.findByRole('heading', { name: heading, level: 1 });
}

describe('School Admin management', () => {
  beforeEach(() => {
    queryClient.clear();
    store.dispatch(
      sessionEstablished({
        id: 'portal-1',
        displayName: 'Portal Admin',
        roles: ['PORTAL_ADMIN'],
        permissions: ['portal-admin-dashboard:view', 'schools:manage'],
        dashboard: 'PORTAL_ADMIN',
      }),
    );
    vi.spyOn(schoolAdminService, 'fetchSchoolChoices').mockResolvedValue([SCHOOL]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.dispatch(sessionCleared());
  });

  it('lists several admins of one school and offers only the actions the backend allows', async () => {
    const fetch = vi.spyOn(schoolAdminService, 'fetchAccounts').mockResolvedValue(
      page([
        account(),
        account({
          id: 'acc-2',
          name: 'Ravi Kumar',
          email: 'ravi@greenvalley.example',
          status: 'DEACTIVATED',
          access: 'ACCOUNT_DEACTIVATED',
          allowedActions: ['EDIT', 'REACTIVATE'],
        }),
      ]),
    );
    const user = userEvent.setup();
    await open(`/app/school-admins?schoolId=${SCHOOL.id}&status=ACTIVE`, 'School Admins');
    expect(fetch).toHaveBeenLastCalledWith(
      expect.objectContaining({ schoolId: SCHOOL.id, status: 'ACTIVE' }),
      expect.anything(),
    );
    expect(await screen.findByText('2 School Admins match')).toBeInTheDocument();

    const ravi = screen.getByRole('link', { name: 'Ravi Kumar' }).closest('tr');
    if (!ravi) throw new Error('row missing');
    await user.click(within(ravi).getByRole('button', { name: /actions/i }));
    expect(await screen.findByRole('menuitem', { name: 'Reactivate' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Deactivate' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Send password reset' })).not.toBeInTheDocument();
  });

  it('names the admin and school before deactivating, and reports what the backend did', async () => {
    vi.spyOn(schoolAdminService, 'fetchAccounts').mockResolvedValue(page([account()]));
    const deactivate = vi.spyOn(schoolAdminService, 'deactivate').mockResolvedValue({
      account: account({
        status: 'DEACTIVATED',
        access: 'ACCOUNT_DEACTIVATED',
        allowedActions: ['EDIT', 'REACTIVATE'],
      }),
      changed: true,
      sessionsRevoked: 1,
    });
    const user = userEvent.setup();
    await open('/app/school-admins', 'School Admins');
    const row = (await screen.findByRole('link', { name: 'Asha Rao' })).closest('tr');
    if (!row) throw new Error('row missing');
    await user.click(within(row).getByRole('button', { name: /actions/i }));
    await user.click(await screen.findByRole('menuitem', { name: 'Deactivate' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Deactivate Asha Rao (Green Valley School)?');
    expect(dialog).toHaveTextContent('cannot sign in');
    await user.click(within(dialog).getByRole('button', { name: 'Deactivate account' }));
    expect(deactivate).toHaveBeenCalledWith('acc-1');
    expect(
      await screen.findByText(/Asha Rao \(Green Valley School\) is deactivated/),
    ).toBeVisible();
  });

  it('starts a password reset only after confirmation and never shows a link', async () => {
    vi.spyOn(schoolAdminService, 'fetchAccount').mockResolvedValue(account());
    vi.spyOn(schoolAdminService, 'fetchHistory').mockResolvedValue({
      available: true,
      entries: [],
    });
    const reset = vi
      .spyOn(schoolAdminService, 'triggerPasswordReset')
      .mockRejectedValueOnce(new ApiError('rateLimited', { status: 429 }))
      .mockResolvedValueOnce({ status: 'SENT', method: 'email', expiresAt: null });
    const user = userEvent.setup();
    await open('/app/school-admins/acc-1', 'Asha Rao Active');

    await user.click(screen.getByRole('button', { name: 'Send password reset' }));
    let dialog = await screen.findByRole('dialog');
    expect(reset).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Send reset email' }));
    expect(await screen.findByText(/sent to this account recently/)).toBeVisible();

    // The dialog stays open on failure; trying again works.
    dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Send reset email' }));
    expect(
      await screen.findByText('A password reset email was sent to asha@greenvalley.example.'),
    ).toBeVisible();
    expect(document.body.textContent).not.toMatch(/token=/);
  });

  it('keeps the input and marks the field when the email already exists', async () => {
    const create = vi.spyOn(schoolAdminService, 'createAccount').mockRejectedValue(
      new ApiError('conflict', {
        status: 409,
        code: 'ACCOUNT_ALREADY_EXISTS',
        fieldErrors: [{ field: 'email', issue: 'An account already uses this email address.' }],
      }),
    );
    const user = userEvent.setup();
    await open('/app/school-admins/new', 'Add School Admin');
    await user.type(screen.getByLabelText(/Full name/), 'New Admin');
    await user.type(screen.getByLabelText(/Email address/), 'taken@example.com');
    await user.type(screen.getByLabelText(/Contact number/), '+91 98765 11111');
    await user.click(screen.getByRole('combobox', { name: /School/ }));
    await user.click(await screen.findByRole('option', { name: /Green Valley School/ }));
    await user.click(screen.getByRole('button', { name: 'Add and send invitation' }));

    expect(await screen.findByText('An account already uses this email address.')).toBeVisible();
    expect(screen.getByLabelText(/Email address/)).toHaveValue('taken@example.com');
    expect(create).toHaveBeenCalledWith({
      name: 'New Admin',
      email: 'taken@example.com',
      mobile: '+91 98765 11111',
      username: null,
      schoolId: SCHOOL.id,
    });
  });
});
