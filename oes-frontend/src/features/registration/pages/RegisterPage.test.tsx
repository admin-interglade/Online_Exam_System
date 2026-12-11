import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { contactVerificationService } from '@/services/registration/contact-verification-service';
import {
  REGISTRATION_QUERY_KEYS,
  registrationService,
} from '@/services/registration/registration-service';
import { store } from '@/store';
import { sessionCleared } from '@/store/slices/auth-slice';
import { type VerificationStatus } from '@/types/contact-verification';
import { type RegistrationOptions } from '@/types/registration';
import { todayIso } from '@/utils/date';

import { REGISTRATION_MESSAGES } from '../registration-form-model';

const OPTIONS: RegistrationOptions = {
  schools: [{ id: 'school-1', name: 'Demo Public School', city: 'Pune' }],
  grades: [
    { value: 5, label: 'Grade 5' },
    { value: 6, label: 'Grade 6' },
  ],
  genders: [
    { value: 'FEMALE', label: 'Female' },
    { value: 'MALE', label: 'Male' },
  ],
  ageRange: { min: 4, max: 18 },
  ageAsOf: todayIso(),
  passwordPolicy: { minLength: 12, maxLength: 128 },
};

const PASSWORD = 'correct horse battery staple';

const NOT_STARTED: VerificationStatus = {
  complete: false,
  nextStep: 'VERIFY_CONTACT',
  policy: {
    otpLength: 6,
    ttlSeconds: 600,
    maxAttempts: 3,
    maxResends: 3,
    resendCooldownSeconds: 60,
  },
  channels: (['email', 'mobile'] as const).map((type) => ({
    type,
    status: 'NOT_SENT' as const,
    failureReason: null,
    destination: type === 'email' ? 'a***@example.com' : '******3210',
    verificationId: null,
    expiresInSeconds: null,
    attemptsRemaining: 3,
    resendsRemaining: 3,
    resendAvailableInSeconds: null,
  })),
};

async function renderAtRegister() {
  await act(() => router.navigate('/register'));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

async function renderRegisterPage() {
  await renderAtRegister();
  return screen.findByRole('form', { name: 'Student registration' });
}

async function choose(user: ReturnType<typeof userEvent.setup>, combobox: RegExp, option: string) {
  await user.click(screen.getByRole('combobox', { name: combobox }));
  await user.click(screen.getByRole('option', { name: option }));
}

/** Pastes instead of typing character by character: same events per field, much faster. */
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
  await choose(user, /^School/, 'Demo Public School, Pune');
  await enter(user, field(/^Parent or guardian name/), 'Rahul Verma');
  await enter(user, field(/^Email address/), 'asha@example.com');
  await enter(user, field(/^Mobile number/), '+91 98765 43210');
  await enter(user, field(/^Address/), '12 Lake Road, Pune');
  await enter(user, field(/^Password/), PASSWORD);
  await enter(user, field(/^Confirm password/), PASSWORD);
}

/** Filling every field is the slowest thing these tests do; allow for a loaded CI machine. */
const FULL_FORM_TIMEOUT_MS = 20_000;

describe('Register page', () => {
  beforeEach(() => {
    store.dispatch(sessionCleared());
    queryClient.clear();
    vi.spyOn(registrationService, 'fetchOptions').mockResolvedValue(OPTIONS);
    vi.spyOn(contactVerificationService, 'fetchStatus').mockResolvedValue(NOT_STARTED);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows client-side errors and sends nothing when the form is incomplete', async () => {
    const register = vi.spyOn(registrationService, 'register');
    const user = userEvent.setup();
    const form = await renderRegisterPage();

    await user.click(within(form).getByRole('button', { name: 'Create account' }));

    expect(await screen.findByText(REGISTRATION_MESSAGES.nameRequired)).toBeInTheDocument();
    expect(screen.getByText(REGISTRATION_MESSAGES.schoolRequired)).toBeInTheDocument();
    expect(register).not.toHaveBeenCalled();
  });

  it('asks for the school name only when the school is not listed', async () => {
    const user = userEvent.setup();
    await renderRegisterPage();
    expect(screen.queryByLabelText(/^School name/)).not.toBeInTheDocument();
    await choose(user, /^School/, 'My school is not listed');
    expect(screen.getByLabelText(/^School name/)).toBeInTheDocument();
  });

  it(
    'registers, then moves to contact verification showing the assigned category',
    async () => {
      const register = vi.spyOn(registrationService, 'register').mockResolvedValue({
        accountId: 'account-1',
        status: 'PENDING_PAYMENT',
        category: { status: 'ASSIGNED', id: 'cat-1', name: 'Middle (Grades 5–7)' },
      });
      const user = userEvent.setup();
      const form = await renderRegisterPage();

      await fillValidForm(user, form);
      await user.click(within(form).getByRole('button', { name: 'Create account' }));

      expect(
        await screen.findByRole('heading', { name: 'Verify your contact details' }),
      ).toBeInTheDocument();
      expect(router.state.location.pathname).toBe('/register/verify');
      expect(await screen.findByText('Your account has been created')).toBeInTheDocument();
      expect(screen.getByText('Middle (Grades 5–7)')).toBeInTheDocument();
      expect(register).toHaveBeenCalledWith(
        expect.objectContaining({
          dateOfBirth: '2014-05-20',
          grade: 6,
          gender: 'FEMALE',
          schoolId: 'school-1',
          schoolNameOther: null,
          mobile: '+919876543210',
          password: PASSWORD,
        }),
      );
    },
    FULL_FORM_TIMEOUT_MS,
  );

  it(
    'marks a duplicate email and mobile on their fields and keeps the input',
    async () => {
      vi.spyOn(registrationService, 'register').mockRejectedValue(
        new ApiError('conflict', {
          status: 409,
          code: 'CONFLICT',
          fieldErrors: [
            { field: 'email', issue: 'x' },
            { field: 'mobile', issue: 'y' },
          ],
        }),
      );
      const user = userEvent.setup();
      const form = await renderRegisterPage();

      await fillValidForm(user, form);
      await user.click(within(form).getByRole('button', { name: 'Create account' }));

      expect(await screen.findByText(REGISTRATION_MESSAGES.emailTaken)).toBeInTheDocument();
      expect(screen.getByText(REGISTRATION_MESSAGES.mobileTaken)).toBeInTheDocument();
      expect(within(form).getByLabelText(/^Email address/)).toHaveFocus();
      expect(within(form).getByLabelText(/^Full name/)).toHaveValue('Asha Verma');
      expect(screen.getByText('Registration was not completed')).toBeInTheDocument();
    },
    FULL_FORM_TIMEOUT_MS,
  );

  it('explains when registration is not open', async () => {
    vi.spyOn(registrationService, 'fetchOptions').mockRejectedValue(
      new ApiError('server', { status: 503, code: 'SERVICE_UNAVAILABLE' }),
    );
    queryClient.setQueryDefaults(REGISTRATION_QUERY_KEYS.options(), { retry: false });
    await renderAtRegister();
    expect(await screen.findByText(/Registration is not open yet/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
