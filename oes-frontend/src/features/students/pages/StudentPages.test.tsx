import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { schoolAdminService } from '@/services/school-admins/school-admin-service';
import { studentAdminService } from '@/services/students/student-admin-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type StudentDetail, type StudentSummary } from '@/types/students';

const SUMMARY: StudentSummary = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Kavya Rao',
  email: 'kavya@example.com',
  mobile: '+919111122222',
  school: { id: '22222222-2222-4222-8222-222222222222', name: 'Green Valley', code: 'SCH-GV' },
  schoolNameOther: null,
  category: { id: '33333333-3333-4333-8333-333333333333', name: 'Junior' },
  categoryStatus: 'ASSIGNED',
  grade: 5,
  status: 'ACTIVE',
  registeredAt: '2026-11-01T06:00:00.000Z',
};

const DETAIL: StudentDetail = {
  ...SUMMARY,
  dateOfBirth: '2016-04-10',
  ageAtRegistration: 10,
  gender: 'FEMALE',
  parentGuardianName: 'Ravi Rao',
  address: '3 Park Lane',
  emailVerified: true,
  mobileVerified: true,
  categoryReviewReason: null,
  deactivation: null,
  mergedInto: null,
  pendingChangeRequestId: null,
  updatedAt: '2026-11-02T06:00:00.000Z',
  allowedActions: ['EDIT', 'DEACTIVATE', 'MERGE'],
};

const page = (items: StudentSummary[]) => ({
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

describe('Student management', () => {
  beforeEach(() => {
    queryClient.clear();
    store.dispatch(
      sessionEstablished({
        id: 'portal-1',
        displayName: 'Portal Admin',
        roles: ['PORTAL_ADMIN'],
        permissions: ['students:read', 'students:manage', 'schools:manage'],
        dashboard: 'PORTAL_ADMIN',
      }),
    );
    vi.spyOn(schoolAdminService, 'fetchSchoolChoices').mockResolvedValue([]);
    vi.spyOn(studentAdminService, 'fetchOptions').mockResolvedValue({
      categories: [{ id: SUMMARY.category?.id ?? '', name: 'Junior', isActive: true }],
      grades: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
      statuses: ['ACTIVE', 'PENDING_PAYMENT', 'DEACTIVATED', 'MERGED'],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.dispatch(sessionCleared());
  });

  it('opens with the dashboard drill-down filter, shows it as an active filter, and resets', async () => {
    const fetch = vi.spyOn(studentAdminService, 'fetchStudents').mockResolvedValue(page([SUMMARY]));
    const user = userEvent.setup();
    await open('/app/students?categoryStatus=PENDING_REVIEW', 'Students');
    expect(fetch).toHaveBeenLastCalledWith(
      expect.objectContaining({ category: 'PENDING_REVIEW' }),
      expect.anything(),
    );
    expect(await screen.findByText('Category: Awaiting category review')).toBeVisible();

    await user.type(screen.getByLabelText('Student name'), 'kav');
    await vi.waitFor(() => {
      expect(fetch).toHaveBeenLastCalledWith(
        expect.objectContaining({ name: 'kav', category: 'PENDING_REVIEW' }),
        expect.anything(),
      );
    });
    await user.click(screen.getByRole('button', { name: 'Reset filters' }));
    await vi.waitFor(() => {
      expect(router.state.location.search).toBe('');
    });
  });

  it('requires a reason before deactivating and shows the backend status', async () => {
    vi.spyOn(studentAdminService, 'fetchStudent').mockResolvedValue(DETAIL);
    const deactivate = vi.spyOn(studentAdminService, 'deactivate').mockResolvedValue({
      student: {
        ...DETAIL,
        status: 'DEACTIVATED',
        allowedActions: ['EDIT', 'REACTIVATE', 'MERGE'],
      },
      changed: true,
      sessionsRevoked: 1,
    });
    const user = userEvent.setup();
    await open(`/app/students/${SUMMARY.id}`, /Kavya Rao/);
    await user.click(screen.getByRole('button', { name: 'Deactivate' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Deactivate account' });
    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/Reason/), 'Fake');
    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/Reason/), ' account');
    await user.click(confirm);
    expect(deactivate).toHaveBeenCalledWith(SUMMARY.id, 'Fake account');
    expect(await screen.findByText('Kavya Rao is now deactivated.')).toBeVisible();
  });

  it(
    'loads each section on its own: a failed one offers a retry, the others still show',
    { timeout: 15_000 },
    async () => {
      vi.spyOn(studentAdminService, 'fetchStudent').mockResolvedValue(DETAIL);
      vi.spyOn(studentAdminService, 'fetchPayments').mockRejectedValue(
        new ApiError('server', { status: 500 }),
      );
      vi.spyOn(studentAdminService, 'fetchResults').mockResolvedValue({
        items: [
          {
            id: 'r1',
            exam: { id: 'e1', code: 'MATH-1', title: 'Maths Level 1' },
            attemptId: 'a1',
            marksObtained: '72',
            totalMarks: '100',
            percentage: '72',
            rank: 4,
            percentile: null,
            grade: null,
            outcome: 'PASS',
            status: 'PUBLISHED',
            publishedAt: '2026-11-20T06:00:00.000Z',
          },
        ],
        truncated: false,
      });
      const user = userEvent.setup();
      await open(`/app/students/${SUMMARY.id}`, /Kavya Rao/);
      await user.click(screen.getByRole('tab', { name: 'Payments' }));
      // Server errors are retried twice by the query client before the error state shows.
      expect(
        await screen.findByText('This section could not be loaded', {}, { timeout: 6000 }),
      ).toBeVisible();
      await user.click(screen.getByRole('tab', { name: 'Results' }));
      expect(await screen.findByText('Maths Level 1')).toBeVisible();
    },
  );

  it('confirms a profile correction and shows the recalculated category', async () => {
    vi.spyOn(studentAdminService, 'fetchStudent').mockResolvedValue(DETAIL);
    const update = vi.spyOn(studentAdminService, 'updateStudent').mockResolvedValue({
      student: { ...DETAIL, grade: 8, category: { id: 'c2', name: 'Senior' } },
      updatedFields: ['grade'],
      categoryRecalculated: true,
      categoryBefore: { status: 'ASSIGNED', id: SUMMARY.category?.id ?? null, name: 'Junior' },
      categoryAfter: { status: 'ASSIGNED', id: 'c2', name: 'Senior' },
    });
    const user = userEvent.setup();
    await open(`/app/students/${SUMMARY.id}/edit`, 'Edit Kavya Rao');
    await user.click(screen.getByRole('combobox', { name: /Grade/ }));
    await user.click(await screen.findByRole('option', { name: 'Grade 8' }));
    await user.type(screen.getByLabelText(/Reason for the correction/), 'Promoted last term');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('The category will be recalculated');
    expect(update).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(update).toHaveBeenCalledWith(SUMMARY.id, { grade: 8, reason: 'Promoted last term' });
    expect(await screen.findByText(/Category recalculated: Junior → Senior/)).toBeVisible();
  });

  it('blocks a conflicting merge and lists the conflicts', async () => {
    const target: StudentSummary = {
      ...SUMMARY,
      id: '44444444-4444-4444-8444-444444444444',
      name: 'Kavya R',
    };
    vi.spyOn(studentAdminService, 'fetchStudent').mockResolvedValue(DETAIL);
    vi.spyOn(studentAdminService, 'fetchStudents').mockResolvedValue(page([target]));
    vi.spyOn(studentAdminService, 'previewMerge').mockResolvedValue({
      source: SUMMARY,
      target,
      toMove: { payments: 1 },
      conflicts: [
        { code: 'SAME_EXAM_REGISTRATION', message: 'Both accounts are registered for MATH-1.' },
      ],
      canMerge: false,
    });
    const merge = vi.spyOn(studentAdminService, 'merge');
    const user = userEvent.setup();
    await open(`/app/students/merge?source=${SUMMARY.id}`, 'Merge duplicate accounts');
    const stays = screen.getByRole('group', { name: 'Account that stays' });
    await user.type(within(stays).getByLabelText('Name or email'), 'kavya');
    await user.click(await within(stays).findByRole('button', { name: 'Choose' }));
    expect(await screen.findByText('Both accounts are registered for MATH-1.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Merge accounts' })).not.toBeInTheDocument();
    expect(merge).not.toHaveBeenCalled();
  });

  it('approves a change request with a reason', async () => {
    vi.spyOn(studentAdminService, 'fetchChangeRequests').mockResolvedValue({
      items: [
        {
          id: 'req-1',
          student: {
            id: SUMMARY.id,
            name: 'Kavya Rao',
            email: SUMMARY.email,
            schoolName: 'Green Valley',
          },
          changes: [
            { field: 'grade', current: 5, requested: 6, currentLabel: null, requestedLabel: null },
          ],
          studentNote: 'I moved up a grade',
          status: 'PENDING',
          createdAt: '2026-12-01T06:00:00.000Z',
          decidedAt: null,
          decidedBy: null,
          decisionReason: null,
        },
      ],
      page: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 },
    });
    const decide = vi.spyOn(studentAdminService, 'decide').mockResolvedValue({
      request: {
        id: 'req-1',
        student: { id: SUMMARY.id, name: 'Kavya Rao', email: SUMMARY.email, schoolName: null },
        changes: [],
        studentNote: null,
        status: 'APPROVED',
        createdAt: '2026-12-01T06:00:00.000Z',
        decidedAt: '2026-12-03T06:00:00.000Z',
        decidedBy: 'Portal Admin',
        decisionReason: 'Checked report card',
      },
      update: {
        updatedFields: ['grade'],
        categoryRecalculated: true,
        categoryBefore: { status: 'ASSIGNED', id: 'c1', name: 'Junior' },
        categoryAfter: { status: 'ASSIGNED', id: 'c1', name: 'Junior' },
      },
    });
    const user = userEvent.setup();
    await open('/app/students/change-requests', 'Profile change requests');
    const card = await screen.findByRole('article', { name: 'Request from Kavya Rao' });
    expect(card).toHaveTextContent('I moved up a grade');
    await user.click(within(card).getByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Reason/), 'Checked report card');
    await user.click(within(dialog).getByRole('button', { name: 'Approve and apply' }));
    expect(decide).toHaveBeenCalledWith('req-1', 'APPROVED', 'Checked report card');
    expect(await screen.findByText('Request approved')).toBeVisible();
  });
});
