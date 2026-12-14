import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { authService, parseSessionUser } from '@/services/auth/auth-service';
import { store } from '@/store';
import { sessionCleared } from '@/store/slices/auth-slice';

import { LOGIN_MESSAGES } from '../login-form-model';

async function renderLogin(): Promise<HTMLElement> {
  await act(() => router.navigate('/login'));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  return screen.findByRole('form', { name: 'Sign in' });
}

async function fill(
  user: ReturnType<typeof userEvent.setup>,
  form: HTMLElement,
  identifier: string,
  password: string,
) {
  await user.click(within(form).getByLabelText(/^Email, mobile number or username/));
  await user.paste(identifier);
  await user.click(within(form).getByLabelText(/^Password/));
  await user.paste(password);
}

const submit = (user: ReturnType<typeof userEvent.setup>, form: HTMLElement) =>
  user.click(within(form).getByRole('button', { name: 'Sign In' }));

describe('Login page', () => {
  beforeEach(() => {
    store.dispatch(sessionCleared());
    queryClient.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('requires an identifier and a password, and sends nothing until both are valid', async () => {
    const login = vi.spyOn(authService, 'login');
    const user = userEvent.setup();
    const form = await renderLogin();

    await submit(user, form);
    expect(await screen.findByText(LOGIN_MESSAGES.identifierRequired)).toBeInTheDocument();
    expect(screen.getByText(LOGIN_MESSAGES.passwordRequired)).toBeInTheDocument();

    await fill(user, form, '12', 'secret');
    await submit(user, form);
    expect(await screen.findByText(LOGIN_MESSAGES.identifierInvalid)).toBeInTheDocument();
    expect(login).not.toHaveBeenCalled();
  });

  it('trims the identifier but never the password, and opens the assigned dashboard', async () => {
    const login = vi.spyOn(authService, 'login').mockResolvedValue({
      id: 'u1',
      displayName: 'Asha Verma',
      roles: ['STUDENT'],
      permissions: ['student-dashboard:view'],
      dashboard: 'STUDENT',
    });
    const user = userEvent.setup();
    const form = await renderLogin();

    await fill(user, form, '  asha@example.com  ', '  pass phrase with spaces ');
    await user.click(within(form).getByLabelText(/^Remember me/));
    await submit(user, form);

    expect(await screen.findByRole('heading', { name: /Welcome back, Asha!/ })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/app/student');
    expect(login).toHaveBeenCalledWith({
      identifier: 'asha@example.com',
      password: '  pass phrase with spaces ',
      rememberMe: true,
    });
  });

  it('shows one generic message for wrong details', async () => {
    vi.spyOn(authService, 'login').mockRejectedValue(
      new ApiError('unauthorized', { status: 401, code: 'INVALID_CREDENTIALS' }),
    );
    const user = userEvent.setup();
    const form = await renderLogin();
    await fill(user, form, 'head.demo', 'wrong password');
    await submit(user, form);
    expect(await screen.findByText(LOGIN_MESSAGES.invalidCredentials)).toBeInTheDocument();
    expect(within(form).getByLabelText(/^Email, mobile number or username/)).toHaveValue(
      'head.demo',
    );
  });

  it('explains a lockout with the wait time and a support link', async () => {
    vi.spyOn(authService, 'login').mockRejectedValue(
      new ApiError('unknown', { status: 423, code: 'ACCOUNT_LOCKED', retryAfterSeconds: 840 }),
    );
    const user = userEvent.setup();
    const form = await renderLogin();
    await fill(user, form, '+91 98765 43210', 'whatever');
    await submit(user, form);
    expect(await screen.findByText('Account temporarily locked')).toBeInTheDocument();
    expect(screen.getByText(/about 14 minutes/)).toBeInTheDocument();
    expect(within(form).getByRole('link', { name: 'Contact support' })).toBeInTheDocument();
  });

  it('tells a student whose exam is open on another device to continue there', async () => {
    vi.spyOn(authService, 'login').mockRejectedValue(
      new ApiError('conflict', { status: 409, code: 'ACTIVE_EXAM_SESSION' }),
    );
    const user = userEvent.setup();
    const form = await renderLogin();
    await fill(user, form, 'asha@example.com', 'correct horse');
    await submit(user, form);
    expect(await screen.findByText('Exam in progress on another device')).toBeInTheDocument();
    expect(screen.getByText(LOGIN_MESSAGES.examActive)).toBeInTheDocument();
  });

  it('sends an unverified student to contact verification', async () => {
    vi.spyOn(authService, 'login').mockRejectedValue(
      new ApiError('forbidden', { status: 403, code: 'CONTACT_VERIFICATION_REQUIRED' }),
    );
    const user = userEvent.setup();
    const form = await renderLogin();
    await fill(user, form, 'asha@example.com', 'correct horse');
    await submit(user, form);
    expect(await screen.findByText('Verification required')).toBeInTheDocument();
    expect(within(form).getByRole('link', { name: 'Verify your contact details' })).toHaveAttribute(
      'href',
      '/register/verify',
    );
  });
});

describe('parseSessionUser', () => {
  it('keeps only supported roles and a dashboard the user actually holds', () => {
    const user = parseSessionUser({
      data: {
        user: {
          id: 'u1',
          displayName: 'Ada',
          roles: ['SCHOOL_ADMIN', 'SUPER_USER'],
          permissions: ['school-admin-dashboard:view', 3],
        },
        dashboard: 'PORTAL_ADMIN',
      },
    });
    expect(user).toEqual({
      id: 'u1',
      displayName: 'Ada',
      roles: ['SCHOOL_ADMIN'],
      permissions: ['school-admin-dashboard:view'],
      dashboard: null,
    });
    expect(parseSessionUser({ data: { roles: ['PORTAL_ADMIN'] } })).toBeNull();
  });
});
