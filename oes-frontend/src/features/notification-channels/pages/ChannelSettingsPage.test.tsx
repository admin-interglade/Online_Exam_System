import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { type Role } from '@/constants/roles';
import { ApiError } from '@/services/api/api-error';
import { notificationChannelService } from '@/services/messaging/messaging-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type ChannelSettings } from '@/types/messaging';

function settings(overrides: Partial<ChannelSettings> = {}): ChannelSettings {
  return {
    sms: {
      enabled: true,
      provider: 'mock',
      senderId: 'OESEXM',
      dltEntityId: '1101234567890',
      dltRequired: true,
      dltStatus: 'CONFIGURED',
      activeTemplateCount: 4,
    },
    whatsapp: {
      available: true,
      enabled: false,
      provider: 'mock',
      approvedTemplateCount: 2,
      activeTemplateCount: 0,
    },
    webhook: {
      status: 'HEALTHY',
      lastReceivedAt: '2026-12-07T06:00:00.000Z',
      lastProvider: 'mock',
    },
    updatedAt: '2026-12-06T06:00:00.000Z',
    updatedBy: 'Priya Nair',
    canManage: true,
    ...overrides,
  };
}

async function open() {
  await act(() => router.navigate('/app/notification-channels'));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  return screen.findByRole('heading', { name: 'Notification channels', level: 1 });
}

function signIn(role: Role, permissions: string[]) {
  store.dispatch(
    sessionEstablished({
      id: 'user-1',
      displayName: 'Signed in',
      roles: [role],
      permissions,
      dashboard: role,
    }),
  );
}

describe('Notification channel configuration', () => {
  beforeEach(() => {
    queryClient.clear();
    signIn('PORTAL_ADMIN', [
      'portal-admin-dashboard:view',
      'notification-channels:read',
      'notification-channels:manage',
    ]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.dispatch(sessionCleared());
  });

  it('shows the configuration and asks before a channel is switched', async () => {
    vi.spyOn(notificationChannelService, 'fetchSettings').mockResolvedValue(settings());
    const update = vi.spyOn(notificationChannelService, 'updateSettings').mockResolvedValue(
      settings({
        sms: { ...settings().sms, enabled: false },
        updatedAt: '2026-12-07T07:00:00.000Z',
      }),
    );
    const user = userEvent.setup();
    await open();

    const sms = screen.getByRole('region', { name: 'SMS' });
    expect(sms).toHaveTextContent('Sender IDOESEXM');
    expect(sms).toHaveTextContent('DLT entity ID1101234567890');
    expect(within(sms).getByText('Configured')).toBeVisible();
    expect(screen.getByRole('region', { name: 'Webhook health' })).toHaveTextContent('Healthy');
    expect(screen.getByRole('button', { name: 'Save configuration' })).toBeDisabled();
    expect(screen.queryByLabelText(/key|secret|token|password/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole('switch', { name: /Send SMS/ }));
    await user.click(screen.getByRole('button', { name: 'Save configuration' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Change which channels send messages?');
    expect(dialog).toHaveTextContent('SMS is switched off');
    expect(update).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(update).not.toHaveBeenCalled();
    expect(screen.getByRole('switch', { name: /Send SMS/ })).not.toBeChecked();

    await user.click(screen.getByRole('button', { name: 'Save configuration' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Save configuration',
      }),
    );
    await waitFor(() => {
      expect(update).toHaveBeenCalledTimes(1);
    });
    expect(update).toHaveBeenCalledWith({
      sms: { enabled: false, senderId: 'OESEXM', dltEntityId: '1101234567890' },
      whatsapp: { enabled: false },
    });
    expect(await screen.findByText('The channel configuration was saved.')).toBeVisible();
  });

  it('validates the IDs locally, saves other edits directly and maps server errors', async () => {
    vi.spyOn(notificationChannelService, 'fetchSettings').mockResolvedValue(settings());
    const update = vi.spyOn(notificationChannelService, 'updateSettings').mockRejectedValue(
      new ApiError('validation', {
        status: 400,
        code: 'VALIDATION_FAILED',
        fieldErrors: [{ field: 'body.sms.senderId', issue: 'This sender ID is not registered.' }],
      }),
    );
    const user = userEvent.setup();
    await open();

    const senderId = screen.getByLabelText(/SMS sender ID/);
    await user.clear(senderId);
    await user.type(senderId, 'A!');
    const entityId = screen.getByLabelText(/DLT entity ID/);
    await user.clear(entityId);
    await user.type(entityId, '12AB');
    await user.click(screen.getByRole('button', { name: 'Save configuration' }));
    expect(await screen.findByText('Use 3 to 11 letters or digits, without spaces.')).toBeVisible();
    expect(screen.getByText('Use 6 to 25 digits.')).toBeVisible();
    expect(update).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.clear(senderId);
    await user.type(senderId, 'NEWHDR');
    await user.clear(entityId);
    await user.type(entityId, '1101234567890');
    await user.click(screen.getByRole('button', { name: 'Save configuration' }));
    expect(await screen.findByText('This sender ID is not registered.')).toBeVisible();
    expect(update).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(senderId).toHaveValue('NEWHDR');
  });

  it('is read-only when the backend says the user cannot manage it', async () => {
    store.dispatch(sessionCleared());
    signIn('ORGANIZATION_ADMIN', [
      'organization-admin-dashboard:view',
      'notification-channels:read',
    ]);
    vi.spyOn(notificationChannelService, 'fetchSettings').mockResolvedValue(
      settings({
        canManage: false,
        whatsapp: { ...settings().whatsapp, available: false, provider: null },
      }),
    );
    await open();
    expect(screen.getByText(/This page is read-only for you/)).toBeVisible();
    expect(screen.queryByRole('form', { name: 'Channel configuration' })).not.toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(screen.getByText(/This deployment has no WhatsApp integration/)).toBeVisible();
  });
});
