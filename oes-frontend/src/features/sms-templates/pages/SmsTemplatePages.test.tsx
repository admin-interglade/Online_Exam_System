import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { smsTemplateService } from '@/services/messaging/messaging-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import {
  type SmsPreview,
  type SmsTemplate,
  type SmsTemplateOptions,
  type SmsValidation,
} from '@/types/messaging';

const VALID: SmsValidation = {
  valid: true,
  characterCount: 24,
  encoding: 'GSM_7',
  segments: 1,
  usedPlaceholders: ['otp'],
  unsupportedPlaceholders: [],
  invalidPlaceholders: [],
  missingRequiredPlaceholders: [],
  dltValidation: { valid: true, message: null },
};
const INVALID: SmsValidation = {
  ...VALID,
  valid: false,
  usedPlaceholders: [],
  missingRequiredPlaceholders: ['otp'],
  dltValidation: { valid: false, message: 'Enter the DLT template ID before activating.' },
};

const PLACEHOLDERS = [
  { name: 'otp', description: 'The one-time password', required: true, sample: '482913' },
];
const OPTIONS: SmsTemplateOptions = {
  eventTypes: [
    {
      code: 'LOGIN_OTP',
      label: 'Login OTP',
      description: 'Sent when a student signs in.',
      mandatory: true,
      emailFallback: false,
      placeholders: PLACEHOLDERS,
    },
  ],
  languages: [{ code: 'en', label: 'English' }],
  statuses: ['DRAFT', 'ACTIVE', 'INACTIVE'],
  saveStatuses: ['DRAFT', 'INACTIVE'],
  dltRequired: true,
  limits: { templateName: 150, templateText: 1000, dltTemplateId: 30, dltApprovedText: 1000 },
};

function template(overrides: Partial<SmsTemplate> = {}): SmsTemplate {
  return {
    id: 't-1',
    templateName: 'Login OTP',
    eventType: 'LOGIN_OTP',
    eventLabel: 'Login OTP',
    language: 'en',
    languageLabel: 'English',
    version: 2,
    templateText: 'Your code is {{otp}}',
    dltTemplateId: '110716',
    dltApprovedText: null,
    status: 'DRAFT',
    latestVersionStatus: 'DRAFT',
    activeVersion: null,
    createdBy: { id: 'u-1', name: 'Priya Nair' },
    updatedBy: null,
    createdAt: '2026-12-07T06:00:00.000Z',
    updatedAt: '2026-12-07T06:10:00.000Z',
    validation: VALID,
    placeholders: PLACEHOLDERS,
    ...overrides,
  };
}

const preview = (validation: SmsValidation): SmsPreview => ({
  version: null,
  text: 'Your code is 482913',
  characterCount: 19,
  encoding: 'GSM_7',
  segments: 1,
  sampleData: { otp: '482913' },
  unresolvedPlaceholders: [],
  validation,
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

describe('SMS template management', () => {
  beforeEach(() => {
    queryClient.clear();
    store.dispatch(
      sessionEstablished({
        id: 'u-1',
        displayName: 'Priya Nair',
        roles: ['PORTAL_ADMIN'],
        permissions: [
          'portal-admin-dashboard:view',
          'message-templates:read',
          'message-templates:manage',
        ],
        dashboard: 'PORTAL_ADMIN',
      }),
    );
    vi.spyOn(smsTemplateService, 'fetchOptions').mockResolvedValue(OPTIONS);
    vi.spyOn(smsTemplateService, 'fetchVersions').mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.dispatch(sessionCleared());
  });

  it('validates the form, shows the backend check while typing and creates a draft once', async () => {
    const check = vi.spyOn(smsTemplateService, 'preview').mockResolvedValue(preview(VALID));
    const create = vi.spyOn(smsTemplateService, 'createTemplate').mockResolvedValue(template());
    vi.spyOn(smsTemplateService, 'fetchTemplate').mockResolvedValue(template());
    const user = userEvent.setup();
    await open('/app/sms-templates/new', 'New SMS template');

    await user.click(screen.getByRole('button', { name: 'Create template' }));
    expect(await screen.findByText('Choose the event type.')).toBeVisible();
    expect(screen.getByText('Choose the language.')).toBeVisible();
    expect(screen.getByText('Enter the template text.')).toBeVisible();
    expect(create).not.toHaveBeenCalled();
    expect(check).not.toHaveBeenCalled();

    await user.click(screen.getByRole('combobox', { name: /Event type/ }));
    await user.click(await screen.findByRole('option', { name: 'Login OTP' }));
    await user.click(screen.getByRole('combobox', { name: /Language/ }));
    await user.click(await screen.findByRole('option', { name: 'English' }));
    await user.type(screen.getByLabelText(/Template text/), 'Your code is ');
    await user.click(screen.getByRole('button', { name: 'Insert {{otp}}' }));
    await waitFor(() => {
      expect(screen.getByLabelText(/Template text/)).toHaveValue('Your code is {{otp}}');
    });

    await user.type(screen.getByLabelText(/DLT template ID/), 'a b');
    await user.tab();
    expect(
      await screen.findByText('Use 4 to 30 letters, digits, hyphens or underscores.'),
    ).toBeVisible();
    await user.clear(screen.getByLabelText(/DLT template ID/));
    await user.type(screen.getByLabelText(/DLT template ID/), '110716');

    expect(await screen.findByTestId('sms-preview-text')).toHaveTextContent('Your code is 482913');
    expect(check).toHaveBeenLastCalledWith(
      {
        kind: 'content',
        templateId: null,
        eventType: 'LOGIN_OTP',
        content: {
          templateText: 'Your code is {{otp}}',
          dltTemplateId: '110716',
          dltApprovedText: null,
        },
      },
      expect.anything(),
    );
    expect(screen.getByText(/19 characters · 1 SMS part/)).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Create template' }));
    await screen.findByRole('heading', { name: /Login OTP/, level: 1 });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({
      eventType: 'LOGIN_OTP',
      language: 'en',
      templateText: 'Your code is {{otp}}',
      dltTemplateId: '110716',
      dltApprovedText: null,
      status: 'DRAFT',
    });
  });

  it('blocks activation while the backend validation is invalid', async () => {
    vi.spyOn(smsTemplateService, 'fetchTemplate').mockResolvedValue(
      template({ validation: INVALID, templateText: 'Your code', dltTemplateId: null }),
    );
    vi.spyOn(smsTemplateService, 'preview').mockResolvedValue(preview(INVALID));
    const changeStatus = vi.spyOn(smsTemplateService, 'changeStatus');
    await open('/app/sms-templates/t-1', /Login OTP/);

    const activate = screen.getByRole('button', { name: 'Activate version 2' });
    expect(activate).toBeDisabled();
    expect(activate).toHaveAttribute('aria-describedby', 'activation-blocked');
    const reasons = screen.getByText('Version 2 cannot be activated yet').closest('[role]');
    expect(reasons).toHaveTextContent('Required but missing: {{otp}}.');
    expect(reasons).toHaveTextContent('Enter the DLT template ID before activating.');
    expect(changeStatus).not.toHaveBeenCalled();
  });

  it('confirms an activation and shows why the backend refused it', async () => {
    vi.spyOn(smsTemplateService, 'fetchTemplate').mockResolvedValue(template());
    vi.spyOn(smsTemplateService, 'preview').mockResolvedValue(preview(VALID));
    const changeStatus = vi.spyOn(smsTemplateService, 'changeStatus').mockRejectedValue(
      new ApiError('validation', {
        status: 422,
        code: 'SMS_TEMPLATE_INVALID',
        fieldErrors: [{ field: 'dltTemplateId', issue: 'The DLT template ID is not registered.' }],
      }),
    );
    const user = userEvent.setup();
    await open('/app/sms-templates/t-1', /Login OTP/);

    await user.click(screen.getByRole('button', { name: 'Activate version 2' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Activate version 2 of Login OTP?');
    expect(changeStatus).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Activate version 2' }));

    expect(await within(dialog).findByText('The DLT template ID is not registered.')).toBeVisible();
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'The backend check found problems with this template, so the version was not activated.',
    );
    expect(changeStatus).toHaveBeenCalledTimes(1);
  });
});
