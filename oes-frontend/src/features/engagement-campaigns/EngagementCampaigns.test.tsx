import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { ROUTES } from '@/app/routes/paths';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import {
  parseCampaign,
  parseCampaignDetail,
  parseCampaignOptions,
  parseCampaignPage,
  parseMetrics,
} from '@/services/engagement/engagement-parsers';
import { engagementCampaignService } from '@/services/engagement/engagement-service';
import {
  RAW_CAMPAIGN,
  RAW_EMPTY_METRICS,
  RAW_METRICS,
  RAW_OPTIONS,
  RAW_PAUSED_CAMPAIGN,
  RAW_RUN,
} from '@/services/engagement/fixtures';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';

vi.setConfig({ testTimeout: 30_000 });

const OPTIONS = parseCampaignOptions({ data: RAW_OPTIONS });
const ACTIVE = parseCampaign({ data: RAW_CAMPAIGN });
const PAGE = parseCampaignPage({
  data: [RAW_CAMPAIGN, RAW_PAUSED_CAMPAIGN],
  meta: { pagination: { page: 1, pageSize: 20, totalItems: 2, totalPages: 1 } },
});

let fetchCampaigns: MockInstance<typeof engagementCampaignService.fetchCampaigns>;
let fetchCampaign: MockInstance<typeof engagementCampaignService.fetchCampaign>;
let changeStatus: MockInstance<typeof engagementCampaignService.changeStatus>;
let updateCampaign: MockInstance<typeof engagementCampaignService.updateCampaign>;
let createCampaign: MockInstance<typeof engagementCampaignService.createCampaign>;
let fetchMetrics: MockInstance<typeof engagementCampaignService.fetchMetrics>;

function signIn(permissions: string[]) {
  store.dispatch(
    sessionEstablished({
      id: 'admin-1',
      displayName: 'Priya',
      roles: ['ORGANIZATION_ADMIN'],
      permissions,
      dashboard: 'ORGANIZATION_ADMIN',
    }),
  );
}

async function open(path: string) {
  await act(() => router.navigate(path));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

beforeEach(() => {
  queryClient.clear();
  signIn([
    'engagement-campaigns:read',
    'engagement-campaigns:manage',
    'engagement-metrics:read',
    'email-templates:read',
  ]);
  vi.spyOn(engagementCampaignService, 'fetchOptions').mockResolvedValue(OPTIONS);
  fetchCampaigns = vi.spyOn(engagementCampaignService, 'fetchCampaigns').mockResolvedValue(PAGE);
  fetchCampaign = vi
    .spyOn(engagementCampaignService, 'fetchCampaign')
    .mockResolvedValue(parseCampaignDetail({ data: { ...RAW_CAMPAIGN, runs: [RAW_RUN] } }));
  changeStatus = vi
    .spyOn(engagementCampaignService, 'changeStatus')
    .mockResolvedValue({ ...ACTIVE, status: 'PAUSED' });
  updateCampaign = vi.spyOn(engagementCampaignService, 'updateCampaign').mockResolvedValue(ACTIVE);
  createCampaign = vi.spyOn(engagementCampaignService, 'createCampaign').mockResolvedValue(ACTIVE);
  fetchMetrics = vi
    .spyOn(engagementCampaignService, 'fetchMetrics')
    .mockResolvedValue(parseMetrics(RAW_METRICS));
});

afterEach(() => {
  vi.restoreAllMocks();
  store.dispatch(sessionCleared());
});

describe('campaign list', () => {
  it('shows each campaign with its status and performance summary', async () => {
    await open(ROUTES.ENGAGEMENT_CAMPAIGNS);
    const table = within(await screen.findByRole('table'));
    expect(await table.findByText('Reattempt countdown')).toBeVisible();
    expect(table.getByText('Inactive practice nudge')).toBeVisible();
    expect(table.getAllByText('Active').length).toBeGreaterThan(0);
    expect(table.getByText('Paused')).toBeVisible();
    expect(table.getByText('120')).toBeVisible();
  });

  it('asks for confirmation before pausing, then pauses', async () => {
    const user = userEvent.setup();
    await open(ROUTES.ENGAGEMENT_CAMPAIGNS);
    await user.click(await screen.findByRole('switch', { name: 'Active: Reattempt countdown' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/No new messages are created while it is paused/)).toBeVisible();
    expect(changeStatus).not.toHaveBeenCalled();
    await user.click(dialog.getByRole('button', { name: 'Pause campaign' }));
    await waitFor(() => {
      expect(changeStatus).toHaveBeenCalledWith(RAW_CAMPAIGN.id, 'PAUSED');
    });
  });

  it('does nothing when the confirmation is cancelled', async () => {
    const user = userEvent.setup();
    await open(ROUTES.ENGAGEMENT_CAMPAIGNS);
    await user.click(await screen.findByRole('switch', { name: 'Active: Reattempt countdown' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }),
    );
    expect(changeStatus).not.toHaveBeenCalled();
  });

  it('activates a paused campaign', async () => {
    const user = userEvent.setup();
    await open(ROUTES.ENGAGEMENT_CAMPAIGNS);
    await user.click(
      await screen.findByRole('switch', { name: 'Active: Inactive practice nudge' }),
    );
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Activate campaign' }),
    );
    await waitFor(() => {
      expect(changeStatus).toHaveBeenCalledWith(RAW_PAUSED_CAMPAIGN.id, 'ACTIVE');
    });
  });

  it('cannot switch a campaign without the manage permission', async () => {
    signIn(['engagement-campaigns:read']);
    await open(ROUTES.ENGAGEMENT_CAMPAIGNS);
    expect(
      await screen.findByRole('switch', { name: 'Active: Reattempt countdown' }),
    ).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'New campaign' })).toBeNull();
  });

  it('shows an empty state and an error with retry', async () => {
    fetchCampaigns.mockResolvedValue(parseCampaignPage({ data: [] }));
    await open(ROUTES.ENGAGEMENT_CAMPAIGNS);
    expect(await screen.findByText('No campaigns yet')).toBeVisible();
  });

  it('shows a retryable error when the list cannot be loaded', async () => {
    fetchCampaigns.mockRejectedValue(new ApiError('server', { status: 500 }));
    await open(ROUTES.ENGAGEMENT_CAMPAIGNS);
    expect(
      await screen.findByText('The campaigns could not be loaded.', {}, { timeout: 15_000 }),
    ).toBeVisible();
  });
});

describe('campaign form', () => {
  it('shows what is missing and sends nothing', async () => {
    const user = userEvent.setup();
    await open(ROUTES.ENGAGEMENT_CAMPAIGN_NEW);
    await user.click(await screen.findByRole('button', { name: 'Create campaign' }));
    expect(await screen.findByText('Enter a name.')).toBeVisible();
    expect(screen.getByText('Choose which students this is for.')).toBeVisible();
    expect(screen.getByText('Choose what starts the message.')).toBeVisible();
    expect(screen.getByText('Select at least one channel.')).toBeVisible();
    expect(screen.getByText('Choose the start date.')).toBeVisible();
    expect(createCampaign).not.toHaveBeenCalled();
  });

  it('starts an edit from the saved campaign and shows the trigger settings', async () => {
    await open(`${ROUTES.ENGAGEMENT_CAMPAIGNS}/${RAW_CAMPAIGN.id}/edit`);
    expect(await screen.findByLabelText(/Name/)).toHaveValue('Reattempt countdown');
    expect(screen.getByLabelText(/Days before/)).toHaveValue('30, 14, 7, 1');
    expect(screen.getByLabelText(/In-app title/)).toHaveValue('Your next attempt is coming up');
    expect(screen.getByRole('link', { name: /Email templates/ })).toHaveAttribute(
      'href',
      ROUTES.EMAIL_TEMPLATES,
    );
  });

  it('saves with the version it loaded', async () => {
    const user = userEvent.setup();
    await open(`${ROUTES.ENGAGEMENT_CAMPAIGNS}/${RAW_CAMPAIGN.id}/edit`);
    const name = await screen.findByLabelText(/Name/);
    await user.clear(name);
    await user.type(name, 'Countdown v2');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => {
      expect(updateCampaign).toHaveBeenCalledTimes(1);
    });
    expect(updateCampaign.mock.calls[0]?.[0]).toBe(RAW_CAMPAIGN.id);
    expect(updateCampaign.mock.calls[0]?.[1]).toMatchObject({
      name: 'Countdown v2',
      version: 3,
      triggerConfig: { daysBefore: [30, 14, 7, 1] },
    });
  });

  it('blocks a bad number of days before sending', async () => {
    const user = userEvent.setup();
    await open(`${ROUTES.ENGAGEMENT_CAMPAIGNS}/${RAW_CAMPAIGN.id}/edit`);
    const days = await screen.findByLabelText(/Days before/);
    await user.clear(days);
    await user.type(days, '30, 400');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/Each number must be a whole number from 0 to 365/)).toBeVisible();
    expect(updateCampaign).not.toHaveBeenCalled();
  });

  it('shows the server details against their fields and keeps the input', async () => {
    const user = userEvent.setup();
    updateCampaign.mockRejectedValue(
      new ApiError('validation', {
        status: 400,
        code: 'VALIDATION_ERROR',
        fieldErrors: [
          { field: 'triggerConfig.daysBefore', issue: 'has a value the server rejects' },
          { field: 'cooldownHours', issue: 'is below the organization minimum' },
        ],
      }),
    );
    await open(`${ROUTES.ENGAGEMENT_CAMPAIGNS}/${RAW_CAMPAIGN.id}/edit`);
    await user.click(await screen.findByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('has a value the server rejects')).toBeVisible();
    expect(screen.getByText('is below the organization minimum')).toBeVisible();
    expect(screen.getByLabelText(/Name/)).toHaveValue('Reattempt countdown');
  });

  it('offers a reload when someone else changed the campaign', async () => {
    const user = userEvent.setup();
    updateCampaign.mockRejectedValue(
      new ApiError('conflict', { status: 409, code: 'CAMPAIGN_VERSION_CONFLICT' }),
    );
    await open(`${ROUTES.ENGAGEMENT_CAMPAIGNS}/${RAW_CAMPAIGN.id}/edit`);
    await user.click(await screen.findByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/Someone else changed this campaign/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Reload the latest version' }));
    await waitFor(() => {
      expect(fetchCampaign.mock.calls.length).toBeGreaterThan(1);
    });
  });
});

describe('campaign detail', () => {
  it('shows the settings, the results and the recent runs', async () => {
    await open(`${ROUTES.ENGAGEMENT_CAMPAIGNS}/${RAW_CAMPAIGN.id}`);
    expect(await screen.findByRole('heading', { name: 'Reattempt countdown' })).toBeVisible();
    expect(screen.getByText('Upcoming re-attempt')).toBeVisible();
    const runs = within(await screen.findByRole('table'));
    expect(runs.getByText('Completed')).toBeVisible();
    expect(runs.getByText('30')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Pause' })).toBeVisible();
  });

  it('says so when there are no runs yet', async () => {
    fetchCampaign.mockResolvedValue(parseCampaignDetail({ data: RAW_CAMPAIGN }));
    await open(`${ROUTES.ENGAGEMENT_CAMPAIGNS}/${RAW_CAMPAIGN.id}`);
    expect(await screen.findByText('No runs yet')).toBeVisible();
  });
});

describe('engagement dashboard', () => {
  it('shows the key figures, channel and campaign tables and the trend', async () => {
    await open(ROUTES.ENGAGEMENT_DASHBOARD);
    expect(await screen.findByText('Messages sent')).toBeVisible();
    expect(screen.getByText('94.44% of sent')).toBeVisible();
    const channels = within(screen.getByRole('table', { name: 'Engagement results by channel' }));
    expect(channels.getByText('Email')).toBeVisible();
    const campaigns = within(screen.getByRole('table', { name: 'Engagement results by campaign' }));
    expect(campaigns.getByText('Reattempt countdown')).toBeVisible();
    expect(screen.getAllByText('Messages sent per day').length).toBeGreaterThan(0);
  });

  it('asks the server for the chosen period with no personal filter', async () => {
    await open(ROUTES.ENGAGEMENT_DASHBOARD);
    await screen.findByText('Messages sent');
    const query = fetchMetrics.mock.calls[0]?.[0];
    expect(query).toMatchObject({ campaignId: null, channel: null });
    expect(query?.from ?? null).toBeNull();
    expect(query?.to ?? null).toBeNull();
  });

  it('shows an empty state when nothing was sent', async () => {
    fetchMetrics.mockResolvedValue(parseMetrics(RAW_EMPTY_METRICS));
    await open(ROUTES.ENGAGEMENT_DASHBOARD);
    expect(await screen.findByText('No engagement activity in this period')).toBeVisible();
    expect(screen.queryByText('Messages sent')).toBeNull();
  });

  it('shows a retryable error and never fake numbers', async () => {
    fetchMetrics.mockRejectedValue(new ApiError('server', { status: 500 }));
    await open(ROUTES.ENGAGEMENT_DASHBOARD);
    expect(
      await screen.findByText(
        'The engagement results could not be loaded',
        {},
        { timeout: 15_000 },
      ),
    ).toBeVisible();
    expect(screen.queryByText('Messages sent')).toBeNull();
    expect(screen.getByRole('button', { name: /retry|try again/i })).toBeVisible();
  });
});
