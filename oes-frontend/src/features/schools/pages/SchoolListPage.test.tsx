import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { schoolService } from '@/services/schools/school-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type School, type SchoolListQuery, type SchoolOptions } from '@/types/schools';

const OPTIONS: SchoolOptions = {
  boards: [{ code: 'CBSE', name: 'CBSE' }],
  states: ['Karnataka'],
  grades: [1, 2, 3],
  statuses: ['ACTIVE', 'DEACTIVATED'],
  code: { minLength: 3, maxLength: 20, pattern: '^[A-Z0-9][A-Z0-9-]{2,19}$' },
  logo: { contentTypes: ['image/png'], maxBytes: 1_048_576 },
  export: { maxRows: 10_000 },
};

const SCHOOL: School = {
  id: 'school-1',
  code: 'SCH-ABC234',
  name: 'Green Valley School',
  board: 'CBSE',
  address: '12 Lake Road',
  city: 'Mysuru',
  state: 'Karnataka',
  contactPerson: 'Asha Rao',
  email: 'office@greenvalley.example',
  phone: '+918212345678',
  logo: null,
  grades: [1, 2],
  status: 'ACTIVE',
  createdAt: '2026-12-03T06:00:00.000Z',
  updatedAt: '2026-12-03T06:00:00.000Z',
};

function page(items: School[]) {
  return {
    items,
    page: { page: 1, pageSize: 20, totalItems: items.length, totalPages: items.length ? 1 : 0 },
  };
}

async function renderList(url: string) {
  await act(() => router.navigate(url));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  return screen.findByRole('heading', { name: 'Schools', level: 1 });
}

describe('School list', () => {
  beforeEach(() => {
    queryClient.clear();
    store.dispatch(
      sessionEstablished({
        id: 'admin-1',
        displayName: 'Portal Admin',
        roles: ['PORTAL_ADMIN'],
        permissions: ['portal-admin-dashboard:view', 'schools:manage'],
        dashboard: 'PORTAL_ADMIN',
      }),
    );
    vi.spyOn(schoolService, 'fetchOptions').mockResolvedValue(OPTIONS);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.dispatch(sessionCleared());
  });

  it('reads search and filters from the URL and keeps them when they change', async () => {
    const fetchSchools = vi
      .spyOn(schoolService, 'fetchSchools')
      .mockImplementation((query: SchoolListQuery) =>
        Promise.resolve(page(query.status === 'ACTIVE' ? [SCHOOL] : [])),
      );
    await renderList('/app/schools?q=green&status=ACTIVE&page=1&sort=-createdAt');

    expect(await screen.findByRole('link', { name: SCHOOL.name })).toBeInTheDocument();
    expect(fetchSchools).toHaveBeenLastCalledWith(
      expect.objectContaining({
        q: 'green',
        status: 'ACTIVE',
        sort: { field: 'createdAt', direction: 'desc' },
      }),
      expect.anything(),
    );
    expect(screen.getByRole('searchbox', { name: /Search/ })).toHaveValue('green');
    expect(screen.getByText('1 school match')).toBeInTheDocument();

    // Opening a school carries the list's search back.
    vi.spyOn(schoolService, 'fetchSchool').mockResolvedValue(SCHOOL);
    vi.spyOn(schoolService, 'fetchAdmins').mockResolvedValue([]);
    await userEvent.click(screen.getByRole('link', { name: SCHOOL.name }));
    await vi.waitFor(() => {
      expect(router.state.location.pathname).toBe('/app/schools/school-1');
    });
    expect(router.state.location.state).toEqual({
      listSearch: '?q=green&status=ACTIVE&page=1&sort=-createdAt',
    });
  });

  it('asks before deactivating and shows the status the backend returns', async () => {
    vi.spyOn(schoolService, 'fetchSchools').mockResolvedValue(page([SCHOOL]));
    const deactivate = vi.spyOn(schoolService, 'deactivateSchool').mockResolvedValue({
      school: { ...SCHOOL, status: 'DEACTIVATED' },
      changed: true,
      schoolAdminSessionsRevoked: 2,
    });
    const user = userEvent.setup();
    await renderList('/app/schools');
    const row = (await screen.findByRole('link', { name: SCHOOL.name })).closest('tr');
    if (!row) throw new Error('row missing');
    await user.click(within(row).getByRole('button', { name: /actions/i }));
    await user.click(await screen.findByRole('menuitem', { name: 'Deactivate' }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Students and all their records are kept');
    expect(deactivate).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Deactivate school' }));
    expect(deactivate).toHaveBeenCalledWith('school-1');
    expect(
      await screen.findByText(/Green Valley School is now deactivated\. 2 School Admin sessions/),
    ).toBeInTheDocument();
  });

  it('separates "no schools yet" from "no matches"', async () => {
    vi.spyOn(schoolService, 'fetchSchools').mockResolvedValue(page([]));
    await renderList('/app/schools?city=Nowhere');
    expect(await screen.findByText('No schools match')).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole('button', { name: 'Clear search and filters' })[0]!);
    expect(await screen.findByText('No schools yet')).toBeInTheDocument();
    expect(router.state.location.search).toBe('');
  });
});
