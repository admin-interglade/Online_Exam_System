import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { competitionRegistrationService } from '@/services/competition-registration/competition-registration-service';
import { notificationsService } from '@/services/notifications/notifications-service';
import { paymentService } from '@/services/payments/payment-service';
import { studentDashboardService } from '@/services/student-dashboard/student-dashboard-service';
import { studentProfileService } from '@/services/student-profile/student-profile-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type RegistrationFee } from '@/types/payments';
import { type StudentDashboard } from '@/types/student-dashboard';
import { type StudentProfile } from '@/types/student-profile';

import {
  ENROLLMENT_MESSAGES,
  ENROLLMENT_VALIDATION,
  enrollmentFieldErrors,
  initialEnrollmentValues,
  stepOfField,
  toEnrollmentRequest,
} from './enrollment-form-model';

const PROFILE: StudentProfile = {
  id: 'u1',
  photo: null,
  personal: {
    name: 'Kavya Rao',
    dateOfBirth: '2014-05-20',
    grade: { value: 6, label: 'Grade 6' },
    gender: 'Female',
    school: { name: 'Demo Public School', listed: true },
  },
  contact: {
    email: 'kavya@example.com',
    mobile: '+919876543210',
    emailVerified: true,
    mobileVerified: true,
    parentGuardianName: 'Ravi Rao',
  },
  address: '12 Lake Road',
  policy: {
    photo: { maxBytes: 2_000_000, allowedTypes: ['image/jpeg'] },
    password: { minLength: 12, maxLength: 128 },
  },
};

const DASHBOARD: StudentDashboard = {
  registration: { status: 'PENDING_PAYMENT' },
  payment: { status: 'PENDING', amountDue: null, canPay: true },
  level: null,
  upcomingExam: {
    id: 'e1',
    title: 'National Math Challenge 2026',
    levelName: 'Level 2',
    startsAt: '2026-12-15T04:30:00Z',
    endsAt: '2026-12-20T06:30:00Z',
    durationMinutes: 3,
    timeZone: 'Asia/Kolkata',
    windowStatus: 'NOT_OPEN',
    startsInSeconds: 86_400,
    endsInSeconds: null,
    canStart: false,
  },
  practice: null,
  latestResult: null,
  leaderboard: null,
  studyMaterials: [],
  notifications: [],
};

const FEE: RegistrationFee = {
  baseAmount: 500,
  taxAmount: null,
  discountAmount: null,
  totalAmount: 500,
  currency: 'INR',
  paymentStatus: 'PENDING',
  paymentId: null,
  examCycleId: null,
  openOrder: null,
};

async function renderAt(path: string) {
  await act(() => router.navigate(path));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

async function openForm() {
  await renderAt('/app/student/competitions/e1/register');
  return screen.findByRole('form', { name: 'Competition registration' });
}

describe('Competition registration page', () => {
  beforeEach(() => {
    queryClient.clear();
    sessionStorage.clear();
    store.dispatch(
      sessionEstablished({
        id: 'u1',
        displayName: 'Kavya Rao',
        roles: ['STUDENT'],
        permissions: ['student-dashboard:view', 'students:read', 'payments:read'],
        dashboard: 'STUDENT',
      }),
    );
    vi.spyOn(notificationsService, 'fetchUnreadCount').mockResolvedValue(0);
    vi.spyOn(studentDashboardService, 'fetchDashboard').mockResolvedValue(DASHBOARD);
    vi.spyOn(studentProfileService, 'fetchProfile').mockResolvedValue(PROFILE);
    vi.spyOn(paymentService, 'fetchRegistrationFee').mockResolvedValue(FEE);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.dispatch(sessionCleared());
  });

  it('shows the competition, the real fee and the profile details', async () => {
    const form = await openForm();
    const panel = screen.getByRole('region', { name: 'Your Big Maths Challenge Awaits!' });
    expect(within(panel).getByText('National Math Challenge 2026')).toBeInTheDocument();
    expect(within(panel).getByText('Level 2')).toBeInTheDocument();
    expect(await within(panel).findByText('₹500.00')).toBeInTheDocument();
    expect(within(form).getByText('Step 1 of 3')).toBeInTheDocument();
    expect(within(form).getByText('Kavya Rao')).toBeInTheDocument();
    expect(within(form).getByText('Demo Public School')).toBeInTheDocument();
    expect(within(form).getByLabelText(/^Parent or guardian name/)).toHaveValue('Ravi Rao');
  });

  it('walks the three steps, registers, then opens the payment page', async () => {
    const register = vi.spyOn(competitionRegistrationService, 'register').mockResolvedValue({
      registrationId: 'r1',
      examId: 'e1',
      status: 'PENDING_PAYMENT',
    });
    const user = userEvent.setup();
    const form = await openForm();

    await user.click(within(form).getByRole('button', { name: 'Next' }));
    expect(await within(form).findByRole('heading', { name: 'Contact Details' })).toHaveFocus();
    expect(within(form).getByLabelText(/^Email address/)).toHaveValue('kavya@example.com');
    await user.click(within(form).getByRole('button', { name: 'Next' }));
    expect(await within(form).findByRole('heading', { name: 'Address & Location' })).toHaveFocus();
    expect(within(form).getByLabelText(/^Street address/)).toHaveValue('12 Lake Road');

    // City, state and PIN are required before submitting.
    await user.click(within(form).getByRole('button', { name: 'Continue to Payment' }));
    expect(await screen.findByText(ENROLLMENT_MESSAGES.cityRequired)).toBeInTheDocument();
    expect(within(form).getByLabelText(/^City/)).toHaveFocus();
    expect(register).not.toHaveBeenCalled();

    await user.type(within(form).getByLabelText(/^City/), 'Pune');
    await user.type(within(form).getByLabelText(/^State \/ Region/), 'Maharashtra');
    await user.type(within(form).getByLabelText(/^PIN/), '411001');
    await user.click(within(form).getByRole('button', { name: 'Continue to Payment' }));

    expect(register).toHaveBeenCalledWith('e1', {
      parentGuardianName: 'Ravi Rao',
      email: 'kavya@example.com',
      mobile: '+919876543210',
      address: { line: '12 Lake Road', city: 'Pune', region: 'Maharashtra', postalCode: '411001' },
    });
    expect(
      await screen.findByRole('heading', { name: 'Complete Your Registration', level: 1 }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/app/student/payment');
  }, 20_000);

  it('offers to continue to payment when the student is already registered', async () => {
    vi.spyOn(competitionRegistrationService, 'register').mockRejectedValue(
      new ApiError('conflict', { status: 409, code: 'ALREADY_REGISTERED' }),
    );
    const user = userEvent.setup();
    const form = await openForm();
    await user.click(within(form).getByRole('button', { name: 'Next' }));
    await user.click(await within(form).findByRole('button', { name: 'Next' }));
    await user.type(await within(form).findByLabelText(/^City/), 'Pune');
    await user.type(within(form).getByLabelText(/^State \/ Region/), 'Maharashtra');
    await user.type(within(form).getByLabelText(/^PIN/), '411001');
    await user.click(within(form).getByRole('button', { name: 'Continue to Payment' }));

    expect(await within(form).findByText('You are already registered')).toBeInTheDocument();
    expect(within(form).getByRole('link', { name: 'Continue to payment' })).toHaveAttribute(
      'href',
      '/app/student/payment',
    );
  });

  it('explains when the competition is not open for registration', async () => {
    await renderAt('/app/student/competitions/other-exam/register');
    expect(
      await screen.findByText('Registration is not open for this competition'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Competition registration' })).toBeNull();
  });
});

describe('competition registration model', () => {
  it('prefills from the profile and builds a trimmed request', () => {
    const values = initialEnrollmentValues(PROFILE);
    expect(values).toMatchObject({ email: 'kavya@example.com', addressLine: '12 Lake Road' });
    expect(
      toEnrollmentRequest({
        ...values,
        mobile: '+91 98765-43210',
        city: ' Pune ',
        region: 'Maharashtra ',
        postalCode: ' 411001',
      }),
    ).toEqual({
      parentGuardianName: 'Ravi Rao',
      email: 'kavya@example.com',
      mobile: '+919876543210',
      address: { line: '12 Lake Road', city: 'Pune', region: 'Maharashtra', postalCode: '411001' },
    });
  });

  it('validates the PIN and maps backend field errors to steps', () => {
    const pin = ENROLLMENT_VALIDATION.postalCode ?? [];
    const values = initialEnrollmentValues(PROFILE);
    expect(pin.map((rule) => rule('4!1', values)).find(Boolean)).toBe(
      ENROLLMENT_MESSAGES.postalCodeInvalid,
    );
    expect(pin.map((rule) => rule('SW1A 1AA', values)).find(Boolean)).toBeUndefined();
    const errors = enrollmentFieldErrors(
      new ApiError('validation', {
        status: 400,
        fieldErrors: [
          { field: 'email', issue: 'x' },
          { field: 'address.city', issue: 'y' },
        ],
      }),
    );
    expect(errors).toEqual({
      email: ENROLLMENT_MESSAGES.fieldRejected,
      city: ENROLLMENT_MESSAGES.fieldRejected,
    });
    expect(stepOfField('email')).toBe(1);
    expect(stepOfField('city')).toBe(2);
  });
});
