import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { whatsappTemplateService } from '@/services/messaging/messaging-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type WhatsappTemplateList } from '@/types/messaging';

const LIST: WhatsappTemplateList = {
  available: true,
  enabled: true,
  provider: 'mock',
  lastSyncedAt: '2026-12-07T06:00:00.000Z',
  canManage: false,
  templates: [
    {
      templateId: 'w-1',
      templateName: 'exam_reminder',
      language: 'en',
      languageLabel: 'English',
      body: 'Hi {{1}}, your exam is tomorrow.',
      variableCount: 1,
      approvalStatus: 'PENDING',
      listedByProvider: true,
      eventType: null,
      eventLabel: null,
      variables: [],
      isActive: false,
      activationBlockers: ['The provider has not approved this template yet.'],
      syncedAt: '2026-12-07T06:00:00.000Z',
      updatedAt: '2026-12-07T06:00:00.000Z',
    },
  ],
  eventTypes: [],
};

async function open() {
  await act(() => router.navigate('/app/whatsapp-templates'));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  return screen.findByRole('heading', { name: 'WhatsApp templates', level: 1 });
}

describe('WhatsApp templates', () => {
  beforeEach(() => {
    queryClient.clear();
    store.dispatch(
      sessionEstablished({
        id: 'u-1',
        displayName: 'Priya Nair',
        roles: ['PORTAL_ADMIN'],
        permissions: ['portal-admin-dashboard:view', 'message-templates:read'],
        dashboard: 'PORTAL_ADMIN',
      }),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.dispatch(sessionCleared());
  });

  it('shows the provider’s approval read-only when the backend does not allow managing', async () => {
    vi.spyOn(whatsappTemplateService, 'fetchTemplates').mockResolvedValue(LIST);
    const sync = vi.spyOn(whatsappTemplateService, 'sync');
    const update = vi.spyOn(whatsappTemplateService, 'updateMapping');
    await open();

    expect(await screen.findByText('exam_reminder')).toBeVisible();
    expect(screen.getByText('Pending approval')).toBeVisible();
    expect(screen.getByText('The provider has not approved this template yet.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Refresh from provider' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /actions/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /approve/i })).not.toBeInTheDocument();
    expect(sync).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('explains that WhatsApp is not set up when the integration is unavailable', async () => {
    vi.spyOn(whatsappTemplateService, 'fetchTemplates').mockResolvedValue({
      ...LIST,
      available: false,
      enabled: false,
      provider: null,
      templates: [],
    });
    await open();
    expect(await screen.findByText('WhatsApp is not set up')).toBeVisible();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
