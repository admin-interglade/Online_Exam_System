import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { env } from '@/app/configuration/env';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { type CaptchaApi, loadCaptchaApi } from '@/components/captcha/captcha-providers';
import { ApiError } from '@/services/api/api-error';
import { publicSiteService } from '@/services/public-site/public-site-service';
import { store } from '@/store';
import { sessionCleared } from '@/store/slices/auth-slice';

import { ENQUIRY_MESSAGES } from './enquiry-form-model';

const CAPTCHA = { provider: 'turnstile', siteKey: 'test-site-key' } as const;

vi.mock('@/app/configuration/env', async (importOriginal) => {
  const actual = await importOriginal<{ env: Record<string, unknown> }>();
  return { ...actual, env: { ...actual.env, captcha: null } };
});

vi.mock('@/components/captcha/captcha-providers', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadCaptchaApi: vi.fn(),
}));

/** Stand-in for the provider script: records the widget so a test can "solve" it. */
function fakeCaptcha() {
  let solve: (token: string) => void = () => undefined;
  const api: CaptchaApi = {
    render: vi.fn((_container: HTMLElement, params: Record<string, unknown>) => {
      solve = params.callback as (token: string) => void;
      return 'widget-1';
    }),
    reset: vi.fn(),
    remove: vi.fn(),
  };
  return {
    api,
    solve: (token: string) => {
      act(() => {
        solve(token);
      });
    },
  };
}

function setCaptchaConfig(value: typeof CAPTCHA | null) {
  (env as { captcha: typeof CAPTCHA | null }).captcha = value;
}

async function renderContactPage() {
  await act(() => router.navigate('/contact'));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  return screen.findByRole('form', { name: 'Enquiry' });
}

async function fillValidEnquiry(user: ReturnType<typeof userEvent.setup>, form: HTMLElement) {
  await user.type(within(form).getByLabelText(/^Name/), '  Asha Rao ');
  await user.type(within(form).getByLabelText(/^Email address/), 'asha@example.com');
  await user.type(within(form).getByLabelText(/^Phone number/), '+91 98765 43210');
  await user.click(within(form).getByRole('radio', { name: 'School' }));
  await user.type(within(form).getByLabelText(/^Message/), 'Please share the program details.');
}

describe('Contact page', () => {
  let captcha: ReturnType<typeof fakeCaptcha>;

  beforeEach(() => {
    store.dispatch(sessionCleared());
    queryClient.clear();
    captcha = fakeCaptcha();
    vi.mocked(loadCaptchaApi).mockResolvedValue(captcha.api);
    setCaptchaConfig(CAPTCHA);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows field-level errors and sends nothing when the form is incomplete', async () => {
    const submit = vi.spyOn(publicSiteService, 'submitEnquiry');
    const user = userEvent.setup();
    const form = await renderContactPage();

    await user.type(within(form).getByLabelText(/^Message/), '   ');
    await user.click(within(form).getByRole('button', { name: 'Send enquiry' }));

    for (const message of [
      ENQUIRY_MESSAGES.nameRequired,
      ENQUIRY_MESSAGES.emailRequired,
      ENQUIRY_MESSAGES.phoneRequired,
      ENQUIRY_MESSAGES.typeRequired,
      ENQUIRY_MESSAGES.messageRequired,
      ENQUIRY_MESSAGES.captchaRequired,
    ]) {
      expect(within(form).getByText(message)).toBeInTheDocument();
    }
    expect(within(form).getByLabelText(/^Name/)).toHaveFocus();
    expect(within(form).getByLabelText(/^Name/)).toHaveAttribute('aria-invalid', 'true');
    expect(submit).not.toHaveBeenCalled();
  });

  it('does not submit until the security check is complete', async () => {
    const submit = vi.spyOn(publicSiteService, 'submitEnquiry');
    const user = userEvent.setup();
    const form = await renderContactPage();

    await fillValidEnquiry(user, form);
    await user.click(within(form).getByRole('button', { name: 'Send enquiry' }));

    expect(within(form).getByText(ENQUIRY_MESSAGES.captchaRequired)).toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();
  });

  it('sends the trimmed enquiry with the CAPTCHA token and confirms with the reference', async () => {
    const submit = vi
      .spyOn(publicSiteService, 'submitEnquiry')
      .mockResolvedValue({ referenceNo: 'ENQ-20261029-0001' });
    const user = userEvent.setup();
    const form = await renderContactPage();

    await fillValidEnquiry(user, form);
    await waitFor(() => {
      expect(captcha.api.render).toHaveBeenCalled();
    });
    captcha.solve('token-1');
    await user.click(within(form).getByRole('button', { name: 'Send enquiry' }));

    const dialog = await screen.findByRole('dialog', { name: 'Enquiry sent' });
    expect(within(dialog).getByText('ENQ-20261029-0001')).toBeInTheDocument();
    expect(submit).toHaveBeenCalledExactlyOnceWith({
      name: 'Asha Rao',
      email: 'asha@example.com',
      phone: '+919876543210',
      school: null,
      enquiryType: 'SCHOOL',
      message: 'Please share the program details.',
      captchaToken: 'token-1',
    });

    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(within(form).getByLabelText(/^Name/)).toHaveValue('');
    expect(within(form).getByLabelText(/^Message/)).toHaveValue('');
  });

  it('keeps the entered values, explains the failure and asks for a new security check', async () => {
    const submit = vi
      .spyOn(publicSiteService, 'submitEnquiry')
      .mockRejectedValueOnce(new ApiError('server', { status: 500 }))
      .mockResolvedValue({ referenceNo: 'ENQ-20261029-0002' });
    const user = userEvent.setup();
    const form = await renderContactPage();

    await fillValidEnquiry(user, form);
    await waitFor(() => {
      expect(captcha.api.render).toHaveBeenCalled();
    });
    captcha.solve('token-1');
    await user.click(within(form).getByRole('button', { name: 'Send enquiry' }));

    const alert = await within(form).findByRole('alert');
    expect(alert).toHaveTextContent('Your enquiry was not sent');
    expect(alert).toHaveTextContent('Something went wrong on our side');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(within(form).getByLabelText(/^Email address/)).toHaveValue('asha@example.com');
    expect(within(form).getByRole('radio', { name: 'School' })).toBeChecked();
    expect(captcha.api.reset).toHaveBeenCalledWith('widget-1');

    // The spent token is gone, so a retry needs a fresh one.
    await user.click(within(form).getByRole('button', { name: 'Send enquiry' }));
    expect(submit).toHaveBeenCalledTimes(1);

    captcha.solve('token-2');
    await user.click(within(form).getByRole('button', { name: 'Send enquiry' }));
    await screen.findByRole('dialog', { name: 'Enquiry sent' });
    expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({ captchaToken: 'token-2' }));
  });

  it('ignores a second click while the enquiry is being sent', async () => {
    let finish: (receipt: { referenceNo: string | null }) => void = () => undefined;
    const submit = vi.spyOn(publicSiteService, 'submitEnquiry').mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const user = userEvent.setup();
    const form = await renderContactPage();

    await fillValidEnquiry(user, form);
    await waitFor(() => {
      expect(captcha.api.render).toHaveBeenCalled();
    });
    captcha.solve('token-1');
    await user.click(within(form).getByRole('button', { name: 'Send enquiry' }));

    const sending = within(form).getByRole('button', { name: /Sending/ });
    expect(sending).toHaveAttribute('aria-busy', 'true');
    await user.click(sending);
    expect(submit).toHaveBeenCalledTimes(1);

    act(() => {
      finish({ referenceNo: null });
    });
    await screen.findByRole('dialog', { name: 'Enquiry sent' });
  });

  it('offers a reload when the security check cannot be loaded', async () => {
    vi.mocked(loadCaptchaApi).mockRejectedValueOnce(new Error('blocked'));
    const user = userEvent.setup();
    const form = await renderContactPage();

    await user.click(await within(form).findByRole('button', { name: 'Reload security check' }));
    await waitFor(() => {
      expect(captcha.api.render).toHaveBeenCalled();
    });
  });

  it('does not offer the form when no CAPTCHA is configured', async () => {
    setCaptchaConfig(null);
    await act(() => router.navigate('/contact'));
    render(
      <AppProviders>
        <App />
      </AppProviders>,
    );

    expect(
      await screen.findByText('The enquiry form is not available right now'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Enquiry' })).not.toBeInTheDocument();
  });
});
