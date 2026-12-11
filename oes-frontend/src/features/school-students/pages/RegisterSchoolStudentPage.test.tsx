import { Provider } from 'react-redux';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { ROLES } from '@/constants/roles';
import { REGISTRATION_MESSAGES } from '@/features/registration/registration-form-model';
import { ApiError } from '@/services/api/api-error';
import { schoolStudentsService } from '@/services/school-students/school-students-service';
import { createAppStore } from '@/store';
import { sessionEstablished } from '@/store/slices/auth-slice';
import { type SchoolStudentDetail, type SchoolStudentOptions } from '@/types/school-students';
import { todayIso } from '@/utils/date';

import { RegisterSchoolStudentPage } from './RegisterSchoolStudentPage';

const PATH = '/app/school/students/new';

const OPTIONS: SchoolStudentOptions = {
  school: { id: 'school-1', name: 'Green Hill School', code: 'GHS-01', city: 'Pune' },
  grades: [
    { value: 6, label: 'Grade 6' },
    { value: 7, label: 'Grade 7' },
  ],
  genders: [
    { value: 'FEMALE', label: 'Female' },
    { value: 'MALE', label: 'Male' },
  ],
  ageRange: { min: 4, max: 18 },
  ageAsOf: todayIso(),
  categories: [{ id: 'cat-1', name: 'Junior' }],
  statuses: ['ACTIVE', 'PENDING_PAYMENT', 'DEACTIVATED', 'MERGED'],
  consent: { requiredBelowAge: 18, capturedAt: 'FIRST_LOGIN' },
  activation: { channels: ['EMAIL', 'SMS'], linkValidHours: 72 },
};

const STUDENT: SchoolStudentDetail = {
  id: '44444444-4444-4444-8444-444444444444',
  name: 'Asha Verma',
  email: 'asha@example.com',
  mobile: '+919876543210',
  grade: 6,
  category: { status: 'ASSIGNED', id: 'cat-1', name: 'Junior', reviewReason: null },
  status: 'PENDING_PAYMENT',
  activation: 'PENDING',
  consent: 'PENDING',
  registeredBySchool: true,
  registeredAt: '2026-12-04T06:00:00.000Z',
  dateOfBirth: '2014-05-20',
  ageAtRegistration: 12,
  gender: 'FEMALE',
  parentGuardianName: 'Rahul Verma',
  guardianEmail: null,
  guardianMobile: null,
  address: '12 Lake Road, Pune',
  emailVerified: false,
  mobileVerified: false,
  school: { id: 'school-1', name: 'Green Hill School', code: 'GHS-01' },
  activationDetails: {
    status: 'PENDING',
    expiresAt: '2026-12-07T06:00:00.000Z',
    lastSentAt: '2026-12-04T06:00:00.000Z',
    sendCount: 1,
    email: 'SENT',
    sms: 'FAILED',
    canResend: true,
    resendAvailableAt: null,
  },
  consentDetails: {
    status: 'PENDING',
    givenAt: null,
    guardianName: null,
    guardianRelationship: null,
  },
  deactivation: null,
  contactEditable: true,
  updatedAt: '2026-12-04T06:00:00.000Z',
  allowedActions: ['EDIT', 'DEACTIVATE', 'RESEND_ACTIVATION'],
};

function renderPage() {
  const store = createAppStore();
  store.dispatch(
    sessionEstablished({
      id: 'admin-1',
      displayName: 'School Admin',
      roles: [ROLES.SCHOOL_ADMIN],
      permissions: ['students:read', 'students:manage'],
      dashboard: ROLES.SCHOOL_ADMIN,
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      { path: PATH, element: <RegisterSchoolStudentPage /> },
      { path: '/app/school/students/:id', element: <p>Student page</p> },
    ],
    { initialEntries: [PATH] },
  );
  render(
    <Provider store={store}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </Provider>,
  );
  return screen.findByRole('form', { name: 'Register a student' });
}

async function choose(user: ReturnType<typeof userEvent.setup>, combobox: RegExp, option: string) {
  await user.click(screen.getByRole('combobox', { name: combobox }));
  await user.click(screen.getByRole('option', { name: option }));
}

async function enter(user: ReturnType<typeof userEvent.setup>, field: HTMLElement, text: string) {
  await user.click(field);
  await user.paste(text);
}

async function fillValidForm(user: ReturnType<typeof userEvent.setup>, form: HTMLElement) {
  const field = (label: RegExp) => within(form).getByLabelText(label);
  await enter(user, field(/^Full name/), 'Asha Verma');
  await enter(user, screen.getByRole('textbox', { name: /date of birth/i }), '05/20/2014');
  await user.tab();
  await choose(user, /^Gender/, 'Female');
  await choose(user, /current grade/i, 'Grade 6');
  await enter(user, field(/^Parent or guardian name/), 'Rahul Verma');
  await enter(user, field(/^Email address/), 'asha@example.com');
  await enter(user, field(/^Mobile number/), '+91 98765 43210');
  await enter(user, field(/^Address/), '12 Lake Road, Pune');
}

const FULL_FORM_TIMEOUT_MS = 20_000;

describe('Register a student (School Admin)', () => {
  let register: MockInstance<typeof schoolStudentsService.register>;

  beforeEach(() => {
    vi.spyOn(schoolStudentsService, 'fetchOptions').mockResolvedValue(OPTIONS);
    vi.spyOn(schoolStudentsService, 'previewCategory').mockResolvedValue({
      age: 12,
      ageIssue: null,
      category: { status: 'ASSIGNED', id: 'cat-1', name: 'Junior', reviewReason: null },
      consentRequired: true,
    });
    register = vi.spyOn(schoolStudentsService, 'register');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the school read-only and sends nothing while required fields are empty', async () => {
    const form = await renderPage();
    expect(within(form).getByLabelText(/^School/)).toHaveValue('Green Hill School (GHS-01)');
    expect(within(form).getByLabelText(/^School/)).toHaveAttribute('readonly');
    // No password: the student sets it from the activation link.
    expect(within(form).queryByLabelText(/^Password/)).not.toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Register student' }));
    expect(await screen.findByText(REGISTRATION_MESSAGES.nameRequired)).toBeInTheDocument();
    expect(screen.getByText(REGISTRATION_MESSAGES.emailRequired)).toBeInTheDocument();
    expect(register).not.toHaveBeenCalled();
  });

  it(
    'previews the category, notes consent, and registers without a school id',
    async () => {
      register.mockResolvedValue({ student: STUDENT, replayed: false });
      const form = await renderPage();
      const user = userEvent.setup();
      await fillValidForm(user, form);

      expect(await screen.findByText('Junior')).toBeInTheDocument();
      expect(screen.getByText('Guardian consent needed')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Register student' }));
      expect(await screen.findByText('Asha Verma is registered')).toBeInTheDocument();
      expect(screen.getByText('A message could not be sent')).toBeInTheDocument();

      const request = register.mock.calls[0]?.[0];
      expect(request).toMatchObject({
        name: 'Asha Verma',
        dateOfBirth: '2014-05-20',
        grade: 6,
        gender: 'FEMALE',
        mobile: '+919876543210',
        guardianEmail: null,
      });
      expect(request).not.toHaveProperty('schoolId');
      expect(request).not.toHaveProperty('password');
      expect(request?.requestId).toMatch(/^[0-9a-f-]{36}$/);

      // "Register another" starts an empty form with a new idempotency key.
      await user.click(screen.getByRole('button', { name: 'Register another student' }));
      const next = await screen.findByRole('form', { name: 'Register a student' });
      expect(within(next).getByLabelText(/^Full name/)).toHaveValue('');
    },
    FULL_FORM_TIMEOUT_MS,
  );

  it(
    'marks a duplicate email on its field and reuses the request id on retry',
    async () => {
      register.mockRejectedValueOnce(
        new ApiError('conflict', {
          code: 'CONFLICT',
          fieldErrors: [{ field: 'email', issue: 'taken' }],
        }),
      );
      register.mockResolvedValueOnce({ student: STUDENT, replayed: true });
      const form = await renderPage();
      const user = userEvent.setup();
      await fillValidForm(user, form);
      await user.click(screen.getByRole('button', { name: 'Register student' }));

      expect(await screen.findByText(REGISTRATION_MESSAGES.emailTaken)).toBeInTheDocument();
      expect(screen.getByText('The student was not registered')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Register student' }));
      expect(await screen.findByText('Asha Verma is registered')).toBeInTheDocument();
      expect(register.mock.calls[1]?.[0].requestId).toBe(register.mock.calls[0]?.[0].requestId);
    },
    FULL_FORM_TIMEOUT_MS,
  );
});
