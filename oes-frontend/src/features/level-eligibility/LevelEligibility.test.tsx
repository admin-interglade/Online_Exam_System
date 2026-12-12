import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { levelEligibilityService } from '@/services/level-eligibility/level-eligibility-service';
import { studentAdminService } from '@/services/students/student-admin-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type EligibilityItem, type EligibilityPage } from '@/types/level-eligibility';

import { LEVEL_ELIGIBILITY_PATHS } from './access';
import {
  describeEligibilityFailure,
  validateGrant,
  validateRevokeReason,
} from './eligibility-model';

vi.setConfig({ testTimeout: 30_000 });

const EXAM_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const STUDENT_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const URL = LEVEL_ELIGIBILITY_PATHS.eligibility(EXAM_ID);

const item = (overrides: Partial<EligibilityItem> = {}): EligibilityItem => ({
  eligibilityId: 'el-1',
  studentId: 'st-1',
  name: 'Asha Rao',
  email: 'asha@example.org',
  school: 'Green School',
  status: 'ELIGIBLE',
  origin: 'QUALIFICATION',
  sourceExam: 'Level 1 Junior 2027',
  sourceAttemptId: 'att-1',
  qualifiedAt: '2026-10-30T12:00:00.000Z',
  expiresAt: '2026-11-15T12:00:00.000Z',
  usedAttempts: 0,
  ...overrides,
});

const page = (items: EligibilityItem[], totalItems = items.length): EligibilityPage => ({
  items,
  page: { page: 1, pageSize: 10, totalItems, totalPages: Math.max(1, Math.ceil(totalItems / 10)) },
});

let listSpy: MockInstance<typeof levelEligibilityService.fetchPage>;
let grantSpy: MockInstance<typeof levelEligibilityService.grant>;
let revokeSpy: MockInstance<typeof levelEligibilityService.revoke>;
let syncSpy: MockInstance<typeof levelEligibilityService.sync>;

function signIn(permissions: string[] = ['exams:read', 'exams:manage']) {
  store.dispatch(
    sessionEstablished({
      id: 'admin-1',
      displayName: 'Org Admin',
      roles: ['ORGANIZATION_ADMIN'],
      permissions,
      dashboard: 'ORGANIZATION_ADMIN',
    }),
  );
}

async function open() {
  await act(() => router.navigate(URL));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  await screen.findByText('Asha Rao');
}

beforeEach(() => {
  queryClient.clear();
  signIn();
  listSpy = vi.spyOn(levelEligibilityService, 'fetchPage').mockResolvedValue(
    page([
      item(),
      item({
        eligibilityId: 'el-2',
        studentId: 'st-2',
        name: 'Ravi Nair',
        email: 'ravi@example.org',
        status: 'USED',
        origin: 'ADMIN',
        sourceExam: null,
        usedAttempts: 1,
      }),
    ]),
  );
  grantSpy = vi.spyOn(levelEligibilityService, 'grant').mockResolvedValue();
  revokeSpy = vi.spyOn(levelEligibilityService, 'revoke').mockResolvedValue();
  syncSpy = vi
    .spyOn(levelEligibilityService, 'sync')
    .mockResolvedValue({ created: 4, alreadyEligible: 10 });
  vi.spyOn(studentAdminService, 'fetchStudents').mockResolvedValue({
    items: [
      {
        id: STUDENT_ID,
        name: 'Meera Iyer',
        email: 'meera@example.org',
        mobile: '9999999999',
        school: null,
        schoolNameOther: null,
        category: null,
        categoryStatus: 'ASSIGNED',
        grade: 6,
        status: 'ACTIVE',
        registeredAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    page: { page: 1, pageSize: 5, totalItems: 1, totalPages: 1 },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  store.dispatch(sessionCleared());
});

describe('eligibility list', () => {
  it('lists students with status, origin, source exam and attempts used', async () => {
    await open();
    const first = screen.getByText('Asha Rao').closest('tr') as HTMLElement;
    expect(first).toHaveTextContent('Eligible');
    expect(first).toHaveTextContent('Qualified');
    expect(first).toHaveTextContent('Level 1 Junior 2027');
    expect(first).toHaveTextContent('Green School');
    const second = screen.getByText('Ravi Nair').closest('tr') as HTMLElement;
    expect(second).toHaveTextContent('Used');
    expect(second).toHaveTextContent('Granted by an administrator');
    expect(listSpy.mock.lastCall?.[1]).toMatchObject({ status: null, search: '', page: 1 });
  });

  it('passes the search and the status filter to the server', async () => {
    const user = userEvent.setup();
    await open();
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'Ash');
    await waitFor(() => {
      expect(listSpy.mock.lastCall?.[1]).toMatchObject({ search: 'Ash', page: 1 });
    });
    await user.click(screen.getByRole('combobox', { name: 'Status' }));
    await user.click(await screen.findByRole('option', { name: 'Used' }));
    await waitFor(() => {
      expect(listSpy.mock.lastCall?.[1]).toMatchObject({ status: 'USED' });
    });
  });

  it('pages through the list', async () => {
    listSpy.mockResolvedValue(page([item()], 25));
    const user = userEvent.setup();
    await open();
    await user.click(await screen.findByRole('button', { name: 'Next page' }));
    await waitFor(() => {
      expect(listSpy.mock.lastCall?.[1]).toMatchObject({ page: 2 });
    });
  });

  it('shows a friendly empty state', async () => {
    listSpy.mockResolvedValue(page([]));
    await act(() => router.navigate(URL));
    render(
      <AppProviders>
        <App />
      </AppProviders>,
    );
    expect(await screen.findByText('Nobody is eligible yet')).toBeInTheDocument();
  });

  it('is view only without the permission to manage exams', async () => {
    signIn(['exams:read']);
    await open();
    expect(screen.getByText('View only')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Grant eligibility' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sync from results' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Actions for Asha Rao' })).not.toBeInTheDocument();
  });
});

describe('sync', () => {
  it('shows how many students were made eligible, then re-reads the list', async () => {
    const user = userEvent.setup();
    await open();
    const calls = listSpy.mock.calls.length;
    await user.click(screen.getByRole('button', { name: 'Sync from results' }));
    expect(await screen.findByText('4 students were made eligible.')).toBeInTheDocument();
    expect(syncSpy).toHaveBeenCalledWith(EXAM_ID);
    await waitFor(() => {
      expect(listSpy.mock.calls.length).toBeGreaterThan(calls);
    });
  });

  it('says so when nobody is new', async () => {
    syncSpy.mockResolvedValue({ created: 0, alreadyEligible: 10 });
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: 'Sync from results' }));
    expect(await screen.findByText(/Nobody new to add: 10 students/)).toBeInTheDocument();
  });
});

describe('grant', () => {
  async function openGrant() {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: 'Grant eligibility' }));
    const dialog = await screen.findByRole('dialog', { name: 'Grant exceptional eligibility' });
    return { user, dialog };
  }

  it('finds a student by name, requires a reason and sends the grant', async () => {
    const { user, dialog } = await openGrant();
    await user.type(within(dialog).getByRole('searchbox', { name: /Find the student/ }), 'Meera');
    await user.click(await within(dialog).findByRole('radio', { name: /Meera Iyer/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Grant eligibility' }));
    expect(await within(dialog).findByText(/at least 5 characters/)).toBeInTheDocument();
    expect(grantSpy).not.toHaveBeenCalled();
    await user.type(
      within(dialog).getByRole('textbox', { name: /Reason/ }),
      'Missed Level 1 by a mark',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Grant eligibility' }));
    await waitFor(() => {
      expect(grantSpy).toHaveBeenCalledWith(EXAM_ID, {
        studentId: STUDENT_ID,
        reason: 'Missed Level 1 by a mark',
        expiresAt: null,
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Grant exceptional eligibility' })).toBeNull();
    });
  });

  it('accepts a pasted student id without searching', async () => {
    const { user, dialog } = await openGrant();
    await user.type(
      within(dialog).getByRole('searchbox', { name: /Find the student/ }),
      STUDENT_ID,
    );
    await user.type(
      within(dialog).getByRole('textbox', { name: /Reason/ }),
      'Approved by the board',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Grant eligibility' }));
    await waitFor(() => {
      expect(grantSpy).toHaveBeenCalledWith(
        EXAM_ID,
        expect.objectContaining({ studentId: STUDENT_ID }),
      );
    });
  });

  it('does not send without a chosen student', async () => {
    const { user, dialog } = await openGrant();
    await user.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'A good reason');
    await user.click(within(dialog).getByRole('button', { name: 'Grant eligibility' }));
    expect(
      await within(dialog).findByText('Choose a student from the results.'),
    ).toBeInTheDocument();
    expect(grantSpy).not.toHaveBeenCalled();
  });

  it('explains ALREADY_ELIGIBLE and keeps the dialog open', async () => {
    grantSpy.mockRejectedValue(new ApiError('conflict', { status: 409, code: 'ALREADY_ELIGIBLE' }));
    const { user, dialog } = await openGrant();
    await user.type(
      within(dialog).getByRole('searchbox', { name: /Find the student/ }),
      STUDENT_ID,
    );
    await user.type(
      within(dialog).getByRole('textbox', { name: /Reason/ }),
      'Approved by the board',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Grant eligibility' }));
    expect(await within(dialog).findByText('Already eligible')).toBeInTheDocument();
    expect(within(dialog).getByText(/already has an active eligibility/)).toBeInTheDocument();
  });
});

describe('revoke', () => {
  async function openRevoke() {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: 'Actions for Asha Rao' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Withdraw eligibility' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Withdraw eligibility of Asha Rao?',
    });
    return { user, dialog };
  }

  it('offers Withdraw only for an active eligibility', async () => {
    const user = userEvent.setup();
    await open();
    expect(screen.getByRole('button', { name: 'Actions for Asha Rao' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Actions for Asha Rao' }));
    expect(await screen.findByRole('menuitem', { name: 'Withdraw eligibility' })).toBeVisible();
    await user.keyboard('{Escape}');
    const used = screen.queryByRole('button', { name: 'Actions for Ravi Nair' });
    if (used) await user.click(used);
    expect(screen.queryByRole('menuitem', { name: 'Withdraw eligibility' })).toBeNull();
  });

  it('requires a reason, then withdraws', async () => {
    const { user, dialog } = await openRevoke();
    await user.click(within(dialog).getByRole('button', { name: 'Withdraw eligibility' }));
    expect(await within(dialog).findByText(/at least 5 characters/)).toBeInTheDocument();
    expect(revokeSpy).not.toHaveBeenCalled();
    await user.type(
      within(dialog).getByRole('textbox', { name: /Reason/ }),
      'Result was re-checked',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Withdraw eligibility' }));
    await waitFor(() => {
      expect(revokeSpy).toHaveBeenCalledWith(EXAM_ID, 'el-1', 'Result was re-checked');
    });
  });

  it('explains a conflict when the eligibility was already used', async () => {
    revokeSpy.mockRejectedValue(new ApiError('conflict', { status: 409 }));
    const { user, dialog } = await openRevoke();
    await user.type(
      within(dialog).getByRole('textbox', { name: /Reason/ }),
      'Result was re-checked',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Withdraw eligibility' }));
    expect(await within(dialog).findByText('It cannot be revoked')).toBeInTheDocument();
    expect(within(dialog).getByText(/already used by an attempt/)).toBeInTheDocument();
  });
});

describe('forms and error mapping', () => {
  it('validates the grant form', () => {
    const now = new Date('2026-11-01T10:00:00');
    const empty = validateGrant({ studentId: '', reason: '', expiryDate: null }, now);
    expect(empty).toHaveProperty('studentId');
    expect(empty).toHaveProperty('reason');
    expect(
      validateGrant({ studentId: STUDENT_ID, reason: 'Valid reason', expiryDate: null }, now),
    ).toEqual({});
    expect(
      validateGrant(
        { studentId: STUDENT_ID, reason: 'Valid reason', expiryDate: '2026-10-31' },
        now,
      ),
    ).toHaveProperty('expiryDate');
    expect(
      validateGrant({ studentId: STUDENT_ID, reason: 'x'.repeat(501), expiryDate: null }, now),
    ).toHaveProperty('reason');
    expect(validateRevokeReason('abc')).toBeDefined();
    expect(validateRevokeReason('a real reason')).toBeUndefined();
  });

  it('maps the contract codes and kinds to our own wording', () => {
    expect(
      describeEligibilityFailure(new ApiError('conflict', { code: 'ALREADY_ELIGIBLE' }), 'grant')
        .title,
    ).toBe('Already eligible');
    expect(
      describeEligibilityFailure(new ApiError('forbidden', { status: 403 }), 'sync').message,
    ).toMatch(/permission/);
    expect(
      describeEligibilityFailure(new ApiError('notFound', { status: 404 }), 'revoke').reload,
    ).toBe(true);
    expect(describeEligibilityFailure(new ApiError('network', {}), 'load').title).toBe(
      'No connection',
    );
    expect(
      describeEligibilityFailure(new ApiError('server', { status: 500 }), 'load').message,
    ).not.toMatch(/500|stack|SQL/i);
  });
});
