import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { configurationService } from '@/services/configuration/configuration-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type Configuration, type ConfigurationSetting } from '@/types/configuration';

function setting(
  overrides: Partial<ConfigurationSetting> &
    Pick<ConfigurationSetting, 'key' | 'label' | 'category'>,
): ConfigurationSetting {
  return {
    description: 'Description.',
    dataType: 'NUMBER',
    value: 5,
    isDefault: true,
    defaultValue: 5,
    min: 1,
    max: 50,
    unit: 'attempts per day',
    options: null,
    maxLength: null,
    sensitive: false,
    restricted: false,
    editable: true,
    lockedReason: null,
    inEffect: true,
    effectNote: null,
    updatedAt: null,
    updatedBy: null,
    ...overrides,
  };
}

const CONFIGURATION: Configuration = {
  categories: [
    { category: 'PRACTICE', label: 'Practice' },
    { category: 'NOTIFICATIONS', label: 'Notifications' },
    { category: 'MAINTENANCE', label: 'Maintenance' },
  ],
  settings: [
    setting({
      key: 'practice.daily-limit',
      label: 'Daily practice limit',
      category: 'PRACTICE',
      sensitive: true,
    }),
    setting({
      key: 'notifications.template.password-reset-link.enabled',
      label: 'Password reset',
      category: 'NOTIFICATIONS',
      dataType: 'BOOLEAN',
      value: true,
      defaultValue: true,
      min: null,
      max: null,
      unit: null,
      editable: false,
      lockedReason: 'Required for account recovery.',
    }),
    setting({
      key: 'maintenance.banner-message',
      label: 'Banner message',
      category: 'MAINTENANCE',
      dataType: 'TEXT',
      value: '',
      defaultValue: '',
      min: null,
      max: null,
      unit: null,
      maxLength: 300,
    }),
    setting({
      key: 'maintenance.banner-enabled',
      label: 'Show the maintenance banner',
      category: 'MAINTENANCE',
      dataType: 'BOOLEAN',
      value: false,
      defaultValue: false,
      min: null,
      max: null,
      unit: null,
      sensitive: true,
    }),
  ],
};

const EMPTY_HISTORY = {
  items: [],
  page: { page: 1, pageSize: 20, totalItems: 0, totalPages: 0 },
  administrators: [],
};

async function openSettings() {
  await act(() => router.navigate('/app/settings'));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  return screen.findByRole('region', { name: 'Practice' });
}

describe('System settings', () => {
  beforeEach(() => {
    queryClient.clear();
    store.dispatch(
      sessionEstablished({
        id: 'portal-1',
        displayName: 'Portal Admin',
        roles: ['PORTAL_ADMIN'],
        permissions: ['configuration:read', 'configuration:manage'],
        dashboard: 'PORTAL_ADMIN',
      }),
    );
    vi.spyOn(configurationService, 'fetchConfiguration').mockResolvedValue(CONFIGURATION);
    vi.spyOn(configurationService, 'fetchMaintenanceBanner').mockResolvedValue({
      enabled: false,
      message: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.dispatch(sessionCleared());
  });

  it('blocks out-of-range values, confirms sensitive changes, and shows the saved values', async () => {
    vi.spyOn(configurationService, 'fetchHistory').mockResolvedValue(EMPTY_HISTORY);
    const update = vi.spyOn(configurationService, 'updateSettings').mockResolvedValue({
      changeSetId: 'set-1',
      updatedCount: 1,
      updatedAt: '2026-12-03T06:00:00.000Z',
      configuration: {
        ...CONFIGURATION,
        settings: CONFIGURATION.settings.map((item) =>
          item.key === 'practice.daily-limit'
            ? {
                ...item,
                value: 12,
                isDefault: false,
                updatedAt: '2026-12-03T06:00:00.000Z',
                updatedBy: { id: 'portal-1', name: 'Portal Admin' },
              }
            : item,
        ),
      },
    });
    const user = userEvent.setup();
    const practice = await openSettings();
    const input = within(practice).getByRole('spinbutton', { name: 'Daily practice limit' });

    await user.clear(input);
    await user.type(input, '99');
    expect(within(practice).getByText('Unsaved change')).toBeVisible();
    await user.click(within(practice).getByRole('button', { name: 'Save changes' }));
    expect(
      within(practice).getByText('Enter a value from 1 to 50 attempts per day.'),
    ).toBeVisible();
    expect(update).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, '12');
    await user.click(within(practice).getByRole('button', { name: 'Save changes' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(
      'Daily practice limit: 5 attempts per day → 12 attempts per day',
    );
    expect(update).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Apply changes' }));
    expect(update).toHaveBeenCalledWith([{ key: 'practice.daily-limit', value: 12 }], true);
    expect(await screen.findByText(/Saved 1 setting/)).toBeVisible();
    expect(screen.getByRole('region', { name: 'Practice' })).toHaveTextContent(
      /Saved: 12 attempts per day · changed .+ by Portal Admin/,
    );
  });

  it('keeps the input and shows the backend reason when a save is rejected', async () => {
    vi.spyOn(configurationService, 'fetchHistory').mockResolvedValue(EMPTY_HISTORY);
    vi.spyOn(configurationService, 'updateSettings').mockRejectedValue(
      new ApiError('validation', {
        status: 400,
        code: 'VALIDATION_FAILED',
        fieldErrors: [
          { field: 'settings.maintenance.banner-message', issue: 'Use plain text without < or >.' },
        ],
      }),
    );
    const user = userEvent.setup();
    await openSettings();
    const section = screen.getByRole('region', { name: 'Maintenance banner message' });
    await user.type(
      within(section).getByRole('textbox', { name: 'Banner message' }),
      'Back at 10 pm',
    );
    expect(within(section).getByText('Back at 10 pm', { selector: 'div' })).toBeVisible();
    await user.click(within(section).getByRole('button', { name: 'Save message' }));
    expect(await within(section).findByText('Use plain text without < or >.')).toBeVisible();
    expect(within(section).getByText(/Nothing was saved/)).toBeVisible();
    expect(within(section).getByRole('textbox', { name: 'Banner message' })).toHaveValue(
      'Back at 10 pm',
    );
  });

  it('shows fixed templates read-only and keeps settings usable when the history fails', async () => {
    vi.spyOn(configurationService, 'fetchHistory').mockRejectedValue(
      new ApiError('forbidden', { status: 403 }),
    );
    await openSettings();
    expect(screen.getByRole('switch', { name: /^Password reset/ })).toBeDisabled();
    expect(screen.getByText(/Required for account recovery/)).toBeVisible();
    expect(await screen.findByText('The change history could not be loaded.')).toBeVisible();
    expect(screen.getByRole('region', { name: 'Practice' })).toBeVisible();
  });

  it('shows the maintenance banner to signed-in users when it is on', async () => {
    vi.spyOn(configurationService, 'fetchHistory').mockResolvedValue(EMPTY_HISTORY);
    vi.spyOn(configurationService, 'fetchMaintenanceBanner').mockResolvedValue({
      enabled: true,
      message: 'Maintenance tonight 10–11 pm',
    });
    await openSettings();
    expect(await screen.findByRole('region', { name: 'Maintenance notice' })).toHaveTextContent(
      'Maintenance tonight 10–11 pm',
    );
  });
});
