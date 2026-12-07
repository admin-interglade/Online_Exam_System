import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { ROUTES } from '@/app/routes/paths';
import { router } from '@/app/routes/router';
import { type Role } from '@/constants/roles';
import { ApiError } from '@/services/api/api-error';
import { emailTemplateService } from '@/services/email/email-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import {
  type EmailPreview,
  type EmailTemplate,
  type EmailTemplateOptions,
  type EmailTemplateVersionSummary,
  type TemplateValidation,
} from '@/types/email';

const VALID: TemplateValidation = {
  valid: true,
  usedPlaceholders: ['studentName'],
  unsupportedPlaceholders: [],
  invalidPlaceholders: [],
  missingRequiredPlaceholders: [],
};
const PLACEHOLDERS = [
  {
    name: 'studentName',
    description: 'Full name of the student',
    required: true,
    sample: 'Asha Rao',
  },
  { name: 'amount', description: 'Amount paid', required: false, sample: '₹500.00' },
];
const OPTIONS: EmailTemplateOptions = {
  eventTypes: [
    {
      code: 'PAYMENT_SUCCESS',
      label: 'Payment successful',
      description: 'Sent when a payment is confirmed.',
      placeholders: PLACEHOLDERS,
    },
  ],
  languages: [
    { code: 'en', label: 'English' },
    { code: 'hi', label: 'Hindi' },
  ],
  statuses: ['DRAFT', 'ACTIVE', 'INACTIVE'],
  saveStatuses: ['DRAFT', 'INACTIVE'],
  limits: { templateName: 150, subject: 200, htmlBody: 100_000, textBody: 50_000 },
};

function template(overrides: Partial<EmailTemplate> = {}): EmailTemplate {
  return {
    id: 't-1',
    templateName: 'Payment receipt',
    eventType: 'PAYMENT_SUCCESS',
    eventLabel: 'Payment successful',
    language: 'en',
    languageLabel: 'English',
    version: 2,
    subject: 'Thanks, {{studentName}}',
    status: 'ACTIVE',
    latestVersionStatus: 'DRAFT',
    activeVersion: 1,
    createdBy: { id: 'u-1', name: 'Priya Nair' },
    createdAt: '2026-12-01T06:00:00.000Z',
    updatedAt: '2026-12-02T06:00:00.000Z',
    htmlBody: '<p>Hello {{studentName}}</p>',
    textBody: 'Hello {{studentName}}',
    updatedBy: { id: 'u-1', name: 'Priya Nair' },
    validation: VALID,
    placeholders: PLACEHOLDERS,
    ...overrides,
  };
}

function version(overrides: Partial<EmailTemplateVersionSummary>): EmailTemplateVersionSummary {
  return {
    version: 1,
    subject: 'Thanks',
    status: 'ACTIVE',
    isActive: true,
    createdBy: { id: 'u-1', name: 'Priya Nair' },
    createdAt: '2026-12-01T06:00:00.000Z',
    updatedAt: '2026-12-01T06:00:00.000Z',
    activatedAt: '2026-12-01T07:00:00.000Z',
    ...overrides,
  };
}

const PREVIEW: EmailPreview = {
  version: null,
  subject: 'Thanks, Asha Rao',
  html: '<p>Hello Asha Rao [coupon]</p>',
  text: 'Hello Asha Rao [coupon]',
  sampleData: { studentName: 'Asha Rao' },
  unresolvedPlaceholders: ['coupon'],
  validation: { ...VALID, valid: false, unsupportedPlaceholders: ['coupon'] },
};

const page = (items: EmailTemplate[]) => ({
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

function signIn(role: Role, permissions: string[]) {
  store.dispatch(
    sessionEstablished({
      id: 'u-1',
      displayName: 'Priya Nair',
      roles: [role],
      permissions,
      dashboard: role,
    }),
  );
}

async function rowMenu(user: ReturnType<typeof userEvent.setup>, name: string) {
  const row = (await screen.findByRole('link', { name })).closest('tr');
  if (!row) throw new Error('row missing');
  await user.click(within(row).getByRole('button', { name: /actions/i }));
  return row;
}

describe('Email template management', () => {
  beforeEach(() => {
    queryClient.clear();
    signIn('PORTAL_ADMIN', [
      'portal-admin-dashboard:view',
      'email-templates:read',
      'email-templates:manage',
    ]);
    vi.spyOn(emailTemplateService, 'fetchOptions').mockResolvedValue(OPTIONS);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.dispatch(sessionCleared());
  });

  it('lists templates with the URL filters and shows why the backend refused an activation', async () => {
    const fetch = vi
      .spyOn(emailTemplateService, 'fetchTemplates')
      .mockResolvedValue(page([template()]));
    const changeStatus = vi.spyOn(emailTemplateService, 'changeStatus').mockRejectedValue(
      new ApiError('validation', {
        status: 422,
        code: 'EMAIL_TEMPLATE_INVALID',
        fieldErrors: [{ field: 'template', issue: 'Unsupported placeholder: coupon' }],
      }),
    );
    const user = userEvent.setup();
    await open(
      '/app/email-templates?eventType=PAYMENT_SUCCESS&language=en&status=ACTIVE',
      'Email templates',
    );
    expect(fetch).toHaveBeenLastCalledWith(
      expect.objectContaining({ eventType: 'PAYMENT_SUCCESS', language: 'en', status: 'ACTIVE' }),
      expect.anything(),
    );

    const row = await rowMenu(user, 'Payment receipt');
    expect(row).toHaveTextContent('Payment successful');
    expect(row).toHaveTextContent('English');
    expect(row).toHaveTextContent('Version 2');
    expect(row).toHaveTextContent('Version 1 is active');
    expect(row).toHaveTextContent('Priya Nair');
    for (const name of [
      'View',
      'Edit',
      'Preview',
      'Send test email',
      'Deactivate',
      'Version history',
    ]) {
      expect(screen.getByRole('menuitem', { name })).toBeVisible();
    }
    await user.click(screen.getByRole('menuitem', { name: 'Activate version 2' }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Activate version 2 of Payment receipt?');
    expect(dialog).toHaveTextContent('replacing version 1');
    expect(dialog).toHaveTextContent(/already queued or sent are not changed/);
    expect(changeStatus).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Activate version 2' }));
    expect(changeStatus).toHaveBeenCalledWith('t-1', { status: 'ACTIVE' });
    expect(await within(dialog).findByText('Unsupported placeholder: coupon')).toBeVisible();
    expect(dialog).toHaveTextContent(/was not activated/);
  });

  it('confirms a deactivation and reports it after the backend accepted', async () => {
    vi.spyOn(emailTemplateService, 'fetchTemplates').mockResolvedValue(page([template()]));
    const changeStatus = vi
      .spyOn(emailTemplateService, 'changeStatus')
      .mockResolvedValue(template({ status: 'DRAFT', activeVersion: null }));
    const user = userEvent.setup();
    await open('/app/email-templates', 'Email templates');
    await rowMenu(user, 'Payment receipt');
    await user.click(screen.getByRole('menuitem', { name: 'Deactivate' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('No new Payment successful emails in English are created');
    await user.click(within(dialog).getByRole('button', { name: 'Deactivate template' }));
    expect(changeStatus).toHaveBeenCalledWith('t-1', { status: 'INACTIVE' });
    expect(await screen.findByText('Payment receipt is deactivated.')).toBeVisible();
  });

  it('validates required fields, inserts placeholders, previews without losing input and creates a draft', async () => {
    const preview = vi.spyOn(emailTemplateService, 'preview').mockResolvedValue(PREVIEW);
    const create = vi
      .spyOn(emailTemplateService, 'createTemplate')
      .mockResolvedValue(template({ id: 't-9', version: 1, activeVersion: null, status: 'DRAFT' }));
    vi.spyOn(emailTemplateService, 'fetchTemplate').mockResolvedValue(
      template({ id: 't-9', version: 1, activeVersion: null, status: 'DRAFT' }),
    );
    vi.spyOn(emailTemplateService, 'fetchVersions').mockResolvedValue([]);
    const user = userEvent.setup();
    await open('/app/email-templates/new', 'New email template');

    await user.click(screen.getByRole('button', { name: 'Create template' }));
    expect(await screen.findByText('Enter the template name.')).toBeVisible();
    expect(screen.getByText('Choose the event type.')).toBeVisible();
    expect(screen.getByText('Enter the HTML body.')).toBeVisible();
    expect(create).not.toHaveBeenCalled();
    expect(screen.getByText('Choose an event type to see its placeholders.')).toBeVisible();

    await user.type(screen.getByLabelText(/Template name/), 'Receipt');
    await user.click(screen.getByRole('combobox', { name: /Event type/ }));
    await user.click(await screen.findByRole('option', { name: 'Payment successful' }));
    await user.click(screen.getByRole('combobox', { name: /Language/ }));
    await user.click(await screen.findByRole('option', { name: 'Hindi' }));
    const placeholders = screen.getByRole('region', { name: 'Supported placeholders' });
    expect(placeholders).toHaveTextContent('{{studentName}}');
    expect(placeholders).toHaveTextContent('Required');
    expect(placeholders).toHaveTextContent('Sample: Asha Rao');

    await user.type(screen.getByLabelText(/Subject/), 'Thanks');
    await user.type(screen.getByLabelText(/HTML body/), 'Hello ');
    await user.click(screen.getByRole('button', { name: 'Insert {{studentName}}' }));
    await waitFor(() => {
      expect(screen.getByLabelText(/HTML body/)).toHaveValue('Hello {{studentName}}');
    });
    await user.type(screen.getByLabelText(/Plain-text body/), 'Hi');
    await user.click(screen.getByRole('button', { name: 'Insert {{studentName}}' }));
    await waitFor(() => {
      expect(screen.getByLabelText(/Plain-text body/)).toHaveValue('Hi{{studentName}}');
    });

    await user.click(screen.getByRole('button', { name: 'Preview' }));
    const dialog = await screen.findByRole('dialog');
    expect(preview).toHaveBeenCalledWith({
      kind: 'content',
      templateId: null,
      eventType: 'PAYMENT_SUCCESS',
      content: {
        subject: 'Thanks',
        htmlBody: 'Hello {{studentName}}',
        textBody: 'Hi{{studentName}}',
      },
    });
    expect(await within(dialog).findByText('Thanks, Asha Rao')).toBeVisible();
    expect(dialog).toHaveTextContent('No sample value for some placeholders');
    expect(dialog).toHaveTextContent('Not available for this event: {{coupon}}.');
    expect(within(dialog).getByTitle('HTML preview')).toHaveAttribute('sandbox', '');
    await user.click(within(dialog).getByRole('tab', { name: 'Plain text' }));
    expect(within(dialog).getByLabelText('Plain-text preview')).toHaveTextContent(
      'Hello Asha Rao [coupon]',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Back to editing' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(screen.getByLabelText(/HTML body/)).toHaveValue('Hello {{studentName}}');

    await user.click(screen.getByRole('button', { name: 'Create template' }));
    await waitFor(() => {
      expect(create).toHaveBeenCalledWith({
        templateName: 'Receipt',
        eventType: 'PAYMENT_SUCCESS',
        language: 'hi',
        subject: 'Thanks',
        htmlBody: 'Hello {{studentName}}',
        textBody: 'Hi{{studentName}}',
        status: 'DRAFT',
      });
    });
    await screen.findByRole('heading', { name: /Payment receipt/, level: 1 });
    expect(router.state.location.pathname).toBe('/app/email-templates/t-9');
  });

  it('edits as a new version with the loaded base version and keeps input when the backend refuses', async () => {
    vi.spyOn(emailTemplateService, 'fetchTemplate').mockResolvedValue(
      template({ latestVersionStatus: 'ACTIVE', activeVersion: 2 }),
    );
    const update = vi.spyOn(emailTemplateService, 'updateTemplate').mockRejectedValue(
      new ApiError('validation', {
        status: 400,
        fieldErrors: [
          { field: 'body.htmlBody', issue: 'Scripts are not allowed in the HTML body.' },
        ],
      }),
    );
    const user = userEvent.setup();
    await open('/app/email-templates/t-1/edit', 'Edit Payment receipt');
    expect(screen.getByText('Saving creates version 3')).toBeVisible();
    expect(screen.getByRole('combobox', { name: /Event type/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();

    await user.type(screen.getByLabelText(/Subject/), '!');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => {
      expect(update).toHaveBeenCalledWith('t-1', {
        templateName: 'Payment receipt',
        subject: 'Thanks, {{studentName}}!',
        htmlBody: '<p>Hello {{studentName}}</p>',
        textBody: 'Hello {{studentName}}',
        status: 'DRAFT',
        baseVersion: 2,
      });
    });
    expect(await screen.findByText('Scripts are not allowed in the HTML body.')).toBeVisible();
    expect(screen.getByText(/Your input is still in the form/)).toBeVisible();
    expect(screen.getByLabelText(/Subject/)).toHaveValue('Thanks, {{studentName}}!');
  });

  it('shows the placeholder check, blocks activation until it passes and marks the active version', async () => {
    vi.spyOn(emailTemplateService, 'fetchTemplate').mockResolvedValue(
      template({
        validation: {
          ...VALID,
          valid: false,
          missingRequiredPlaceholders: [{ name: 'studentName', missingIn: ['textBody'] }],
        },
      }),
    );
    vi.spyOn(emailTemplateService, 'fetchVersions').mockResolvedValue([
      version({}),
      version({ version: 2, status: 'DRAFT', isActive: false, activatedAt: null }),
    ]);
    const preview = vi
      .spyOn(emailTemplateService, 'preview')
      .mockResolvedValue({ ...PREVIEW, version: 1, unresolvedPlaceholders: [], validation: VALID });
    const user = userEvent.setup();
    await open('/app/email-templates/t-1', /Payment receipt/);

    expect(screen.getByText('Version 1 is active')).toBeVisible();
    expect(
      screen.getByText('Required placeholder {{studentName}} is missing from the plain-text body.'),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Activate version 2' })).toBeDisabled();

    const history = await screen.findByRole('region', { name: 'Version history' });
    const rows = await within(history).findAllByRole('row');
    expect(rows[1]).toHaveTextContent('Version 2');
    expect(rows[2]).toHaveTextContent('Version 1');
    expect(rows[2]).toHaveTextContent('In use');
    expect(rows[1]).not.toHaveTextContent('In use');
    expect(history).toHaveTextContent(/already queued or sent are not changed/);
    expect(within(history).queryByRole('button', { name: 'Activate version 1' })).toBeNull();

    await user.click(within(history).getByRole('button', { name: 'Preview version 1' }));
    expect(preview).toHaveBeenCalledWith({ kind: 'saved', templateId: 't-1', version: 1 });
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Version 1')).toBeVisible();
  });

  it('confirms a test email before sending it and never sends the same confirmation twice', async () => {
    vi.spyOn(emailTemplateService, 'fetchTemplate').mockResolvedValue(template());
    vi.spyOn(emailTemplateService, 'fetchVersions').mockResolvedValue([]);
    const sendTest = vi
      .spyOn(emailTemplateService, 'sendTest')
      .mockRejectedValueOnce(new ApiError('server', { status: 502 }))
      .mockResolvedValue({
        status: 'SENT',
        recipientEmail: 'qa@example.com',
        subject: '[TEST] Thanks, Asha Rao',
        version: 2,
        sentAt: '2026-12-07T06:00:00.000Z',
        replayed: false,
      });
    const user = userEvent.setup();
    await open('/app/email-templates/t-1', /Payment receipt/);
    await user.click(screen.getByRole('button', { name: 'Send test email' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/does not start a registration, payment, result/);

    await user.click(within(dialog).getByRole('button', { name: 'Review and confirm' }));
    expect(await within(dialog).findByText('Enter the recipient email address.')).toBeVisible();
    await user.type(within(dialog).getByLabelText(/Recipient email address/), 'not-an-email');
    await user.click(within(dialog).getByRole('button', { name: 'Review and confirm' }));
    expect(sendTest).not.toHaveBeenCalled();

    await user.clear(within(dialog).getByLabelText(/Recipient email address/));
    await user.type(within(dialog).getByLabelText(/Recipient email address/), 'qa@example.com');
    await user.click(within(dialog).getByRole('button', { name: 'Review and confirm' }));
    expect(dialog).toHaveTextContent(
      'Send version 2 of Payment receipt as a test to qa@example.com?',
    );
    expect(sendTest).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Send test email' }));
    expect(
      await within(dialog).findByText(/The email provider did not accept the test email/),
    ).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: 'Try again' }));
    expect(await within(dialog).findByText(/Sent to qa@example.com/)).toBeVisible();

    expect(sendTest).toHaveBeenCalledTimes(2);
    const [first, second] = sendTest.mock.calls;
    expect(first?.[0]).toBe('t-1');
    expect(first?.[1]).toMatchObject({ recipientEmail: 'qa@example.com', version: 2 });
    expect(first?.[1].requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(second?.[1].requestId).toBe(first?.[1].requestId);
  });

  it('is not reachable for an Organization Admin', async () => {
    store.dispatch(sessionCleared());
    signIn('ORGANIZATION_ADMIN', ['organization-admin-dashboard:view', 'email-notifications:read']);
    const fetch = vi.spyOn(emailTemplateService, 'fetchTemplates');
    await act(() => router.navigate('/app/email-templates'));
    render(
      <AppProviders>
        <App />
      </AppProviders>,
    );
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(ROUTES.UNAUTHORIZED);
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});
