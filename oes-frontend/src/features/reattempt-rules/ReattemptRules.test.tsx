import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { ROUTES } from '@/app/routes/paths';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { RAW_RULE } from '@/services/reattempt/fixtures';
import { readRule } from '@/services/reattempt/reattempt-parsers';
import { reattemptService } from '@/services/reattempt/reattempt-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';

vi.setConfig({ testTimeout: 30_000 });

const RULE = readRule(RAW_RULE);
const OLDER = readRule({ ...RAW_RULE, ruleId: 'rule-1', version: 1, maxAttempts: 2 });

let fetchRule: MockInstance<typeof reattemptService.fetchRule>;
let saveRule: MockInstance<typeof reattemptService.saveRule>;

function signIn(permissions: string[]) {
  store.dispatch(
    sessionEstablished({
      id: 'admin-1',
      displayName: 'Priya',
      roles: ['PORTAL_ADMIN'],
      permissions,
      dashboard: 'PORTAL_ADMIN',
    }),
  );
}

async function open(search = '') {
  await act(() => router.navigate(`${ROUTES.REATTEMPT_RULES}${search}`));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

beforeEach(() => {
  queryClient.clear();
  signIn(['reattempt-rules:read', 'reattempt-rules:manage']);
  fetchRule = vi.spyOn(reattemptService, 'fetchRule').mockResolvedValue(RULE);
  vi.spyOn(reattemptService, 'fetchRuleHistory').mockResolvedValue([RULE, OLDER]);
  saveRule = vi
    .spyOn(reattemptService, 'saveRule')
    .mockResolvedValue({ rule: { ...RULE, version: 3, maxAttempts: 5 }, changed: true });
});

afterEach(() => {
  vi.restoreAllMocks();
  store.dispatch(sessionCleared());
});

async function review(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Review and save' }));
}

describe('re-attempt rules page', () => {
  it('shows the active version, its source and the version history', async () => {
    await open();
    expect((await screen.findAllByText('Level 1 default')).length).toBeGreaterThan(0);
    expect(screen.getByText('Version 2')).toBeVisible();
    expect(screen.getByLabelText('Maximum attempts')).toHaveValue('3');
    const table = within(await screen.findByRole('table'));
    expect(table.getByText('v2')).toBeVisible();
    expect(table.getByText('v1')).toBeVisible();
  });

  it('disables the fee while re-attempts are free', async () => {
    await open();
    expect(await screen.findByLabelText('Re-attempt fee')).toBeDisabled();
  });

  it('saves after a confirmation, sending the numbers and no exam id', async () => {
    const user = userEvent.setup();
    await open();
    const field = await screen.findByLabelText('Maximum attempts');
    await user.clear(field);
    await user.type(field, '5');
    await review(user);
    expect(saveRule).not.toHaveBeenCalled();
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/creates version 3 for all Level 1 exams/)).toBeVisible();
    await user.click(dialog.getByRole('button', { name: 'Save rules' }));
    await waitFor(() => {
      expect(saveRule).toHaveBeenCalledTimes(1);
    });
    const body = saveRule.mock.calls[0]?.[0];
    expect(body).toMatchObject({ maxAttempts: 5, coolingPeriodDays: 30, reattemptFee: 0 });
    expect(body && 'examId' in body).toBe(false);
  });

  it('says so when the server reports no changes', async () => {
    const user = userEvent.setup();
    saveRule.mockResolvedValue({ rule: RULE, changed: false });
    await open();
    await review(user);
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save rules' }),
    );
    expect(
      await screen.findByText('No changes to save: these settings are already active.'),
    ).toBeVisible();
  });

  it('shows server 400 details against their fields and keeps the input', async () => {
    const user = userEvent.setup();
    saveRule.mockRejectedValue(
      new ApiError('validation', {
        status: 400,
        code: 'VALIDATION_ERROR',
        fieldErrors: [{ field: 'coolingPeriodDays', issue: 'must be at most 365' }],
      }),
    );
    await open();
    const field = await screen.findByLabelText('Cooling period (days)');
    await user.clear(field);
    await user.type(field, '40');
    await review(user);
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save rules' }),
    );
    expect(
      await screen.findByText('Some values were not accepted. Check the highlighted fields.'),
    ).toBeVisible();
    expect(
      await screen.findByText('The server did not accept this value. Check it and try again.'),
    ).toBeVisible();
    expect(screen.getByLabelText('Cooling period (days)')).toHaveValue('40');
  });

  it('blocks an invalid form before asking the server', async () => {
    const user = userEvent.setup();
    await open();
    const field = await screen.findByLabelText('Maximum attempts');
    await user.clear(field);
    await user.type(field, '0');
    await review(user);
    expect(await screen.findByText(/must be between 1 and 20/)).toBeVisible();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(saveRule).not.toHaveBeenCalled();
  });

  it('loads the rules of one exam from the URL and sends its id when saving', async () => {
    const user = userEvent.setup();
    fetchRule.mockResolvedValue({ ...RULE, source: 'EXAM', examId: 'exam-7', version: 1 });
    await open('?examId=exam-7');
    expect(await screen.findByText('This exam only')).toBeVisible();
    expect(fetchRule).toHaveBeenCalledWith('exam-7', expect.anything());
    await review(user);
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save rules' }),
    );
    await waitFor(() => {
      expect(saveRule).toHaveBeenCalledWith(expect.objectContaining({ examId: 'exam-7' }));
    });
  });

  it('is read-only without the manage permission', async () => {
    store.dispatch(sessionCleared());
    signIn(['reattempt-rules:read']);
    await open();
    expect(await screen.findByText('You can view these rules but not change them.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Review and save' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Maximum attempts')).toBeDisabled();
  });
});
