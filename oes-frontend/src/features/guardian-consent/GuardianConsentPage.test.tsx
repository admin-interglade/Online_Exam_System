import { Provider } from 'react-redux';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ROLES } from '@/constants/roles';
import { guardianConsentService } from '@/services/school-students/school-students-service';
import { createAppStore } from '@/store';
import { sessionEstablished } from '@/store/slices/auth-slice';
import { type OwnConsent } from '@/types/school-students';

import { GuardianConsentPage } from './GuardianConsentPage';

const PENDING: OwnConsent = {
  status: 'PENDING',
  statement: 'I agree that my child may take part.',
  version: '2026-12-v1',
  relationships: ['MOTHER', 'FATHER', 'LEGAL_GUARDIAN', 'OTHER'],
  givenAt: null,
  guardianName: null,
  guardianRelationship: null,
};

function renderPage() {
  const store = createAppStore();
  store.dispatch(
    sessionEstablished({
      id: 'student-1',
      displayName: 'Asha',
      roles: [ROLES.STUDENT],
      permissions: ['students:read'],
      dashboard: ROLES.STUDENT,
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [{ path: '/app/student/guardian-consent', element: <GuardianConsentPage /> }],
    { initialEntries: ['/app/student/guardian-consent'] },
  );
  render(
    <Provider store={store}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </Provider>,
  );
}

describe('Guardian consent page', () => {
  beforeEach(() => {
    vi.spyOn(guardianConsentService, 'fetch').mockResolvedValue(PENDING);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('requires name, relationship and acceptance, then records consent', async () => {
    const give = vi.spyOn(guardianConsentService, 'give').mockResolvedValue({
      ...PENDING,
      status: 'GIVEN',
      givenAt: '2026-12-04T06:00:00.000Z',
      guardianName: 'Rahul Verma',
      guardianRelationship: 'FATHER',
    });
    renderPage();
    expect(await screen.findByText(PENDING.statement)).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Give consent' }));
    expect(
      screen.getByText('The parent or guardian must accept the statement.'),
    ).toBeInTheDocument();
    expect(give).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/full name/), 'Rahul Verma');
    await user.click(screen.getByRole('radio', { name: 'Father' }));
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Give consent' }));
    expect(give).toHaveBeenCalledWith({
      guardianName: 'Rahul Verma',
      guardianRelationship: 'FATHER',
      accepted: true,
      version: '2026-12-v1',
    });
    expect(await screen.findByText('Consent given')).toBeInTheDocument();
  });
});
