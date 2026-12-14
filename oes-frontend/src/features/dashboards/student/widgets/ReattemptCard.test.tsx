import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { queryClient } from '@/app/providers/app-services';
import { ROUTES } from '@/app/routes/paths';
import { ApiError } from '@/services/api/api-error';
import { RAW_ELIGIBLE, RAW_NOT_ELIGIBLE } from '@/services/reattempt/fixtures';
import { parseEligibility } from '@/services/reattempt/reattempt-parsers';
import { reattemptService } from '@/services/reattempt/reattempt-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';

import { ReattemptCard } from './ReattemptCard';

const eligibility = (raw: unknown) => parseEligibility({ data: raw });

function signIn(permissions: string[]) {
  store.dispatch(
    sessionEstablished({
      id: 'student-1',
      displayName: 'Aniket',
      roles: ['STUDENT'],
      permissions,
      dashboard: 'STUDENT',
    }),
  );
}

function renderCard() {
  return render(
    <Provider store={store}>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <ReattemptCard />
        </MemoryRouter>
      </QueryClientProvider>
    </Provider>,
  );
}

beforeEach(() => {
  queryClient.clear();
  signIn(['reattempt:use']);
});

afterEach(() => {
  vi.restoreAllMocks();
  store.dispatch(sessionCleared());
});

describe('dashboard re-attempt card', () => {
  it('links to the re-attempt page when the server says the student is eligible', async () => {
    vi.spyOn(reattemptService, 'fetchEligibility').mockResolvedValue(eligibility(RAW_ELIGIBLE));
    renderCard();
    expect(await screen.findByRole('link', { name: /Register for next attempt/ })).toHaveAttribute(
      'href',
      ROUTES.STUDENT_REATTEMPT,
    );
  });

  it('shows the date the next attempt opens during the cooling period', async () => {
    vi.spyOn(reattemptService, 'fetchEligibility').mockResolvedValue(eligibility(RAW_NOT_ELIGIBLE));
    renderCard();
    expect(await screen.findByText('Your next attempt opens on 1 December 2026.')).toBeVisible();
  });

  it('shows nothing for any other answer, and nothing when the request fails', async () => {
    const spy = vi
      .spyOn(reattemptService, 'fetchEligibility')
      .mockResolvedValue(eligibility({ ...RAW_NOT_ELIGIBLE, reasonCode: 'MAX_ATTEMPTS_REACHED' }));
    const { container } = renderCard();
    await waitFor(() => {
      expect(spy).toHaveBeenCalled();
    });
    expect(container).toBeEmptyDOMElement();

    spy.mockRejectedValue(new ApiError('forbidden', { status: 403 }));
    await queryClient.invalidateQueries();
    expect(container).toBeEmptyDOMElement();
  });

  it('does not ask the server without the permission', () => {
    store.dispatch(sessionCleared());
    signIn(['exams:read']);
    const spy = vi.spyOn(reattemptService, 'fetchEligibility');
    const { container } = renderCard();
    expect(spy).not.toHaveBeenCalled();
    expect(container).toBeEmptyDOMElement();
  });
});
