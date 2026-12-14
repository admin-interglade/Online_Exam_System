import { BellRing, ChartNoAxesCombined } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { ROUTES } from '@/app/routes/paths';
import { type FeatureModule } from '@/app/routes/route-handle';

import { CAMPAIGN_MANAGE, CAMPAIGN_READ, METRICS_READ } from './access';

/**
 * Engagement campaigns and their dashboard (Organization Admin and Portal Admin). Usability only:
 * the backend authorizes every call and scopes it to the session's organization.
 */
export const engagementCampaignsModule: FeatureModule = {
  id: 'engagement-campaigns',
  routes: [
    {
      element: <RequireAccess requirement={CAMPAIGN_MANAGE} />,
      children: [
        {
          path: ROUTES.ENGAGEMENT_CAMPAIGN_NEW,
          handle: { title: 'New campaign', breadcrumb: 'New campaign' },
          lazy: async () => ({
            Component: (await import('./pages/CampaignFormPage')).CampaignFormPage,
          }),
        },
        {
          path: ROUTES.ENGAGEMENT_CAMPAIGN_EDIT_PATTERN,
          handle: { title: 'Edit campaign', breadcrumb: 'Edit campaign' },
          lazy: async () => ({
            Component: (await import('./pages/CampaignFormPage')).CampaignFormPage,
          }),
        },
      ],
    },
    {
      element: <RequireAccess requirement={CAMPAIGN_READ} />,
      children: [
        {
          path: ROUTES.ENGAGEMENT_CAMPAIGNS,
          handle: { title: 'Engagement campaigns', breadcrumb: 'Engagement campaigns' },
          lazy: async () => ({
            Component: (await import('./pages/CampaignListPage')).CampaignListPage,
          }),
        },
        {
          path: ROUTES.ENGAGEMENT_CAMPAIGN_DETAIL_PATTERN,
          handle: { title: 'Campaign', breadcrumb: 'Campaign' },
          lazy: async () => ({
            Component: (await import('./pages/CampaignDetailPage')).CampaignDetailPage,
          }),
        },
      ],
    },
    {
      element: <RequireAccess requirement={METRICS_READ} />,
      children: [
        {
          path: ROUTES.ENGAGEMENT_DASHBOARD,
          handle: { title: 'Engagement dashboard', breadcrumb: 'Engagement dashboard' },
          lazy: async () => ({
            Component: (await import('./pages/EngagementDashboardPage')).EngagementDashboardPage,
          }),
        },
      ],
    },
  ],
  navigation: [
    {
      id: 'engagement-campaigns',
      label: 'Engagement campaigns',
      to: ROUTES.ENGAGEMENT_CAMPAIGNS,
      icon: BellRing,
      access: CAMPAIGN_READ,
      order: 86.1,
    },
    {
      id: 'engagement-dashboard',
      label: 'Engagement dashboard',
      to: ROUTES.ENGAGEMENT_DASHBOARD,
      icon: ChartNoAxesCombined,
      access: METRICS_READ,
      order: 86.2,
    },
  ],
};
