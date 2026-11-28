import { type RouteObject } from 'react-router';

import { ROUTES } from '@/app/routes/paths';
import { type FeatureModule, type RouteHandle } from '@/app/routes/route-handle';

import { INFO_PAGES } from './content/info-pages';
import { type InfoPageId } from './types';

const handle = (value: RouteHandle): RouteHandle => value;

const INFO_ROUTES: ReadonlyArray<{ path: string; pageId: InfoPageId }> = [
  { path: ROUTES.FAQ, pageId: 'faq' },
  { path: ROUTES.EXAM_RULES, pageId: 'exam-rules' },
  { path: ROUTES.TERMS, pageId: 'terms' },
  { path: ROUTES.PRIVACY_POLICY, pageId: 'privacy-policy' },
  { path: ROUTES.REFUND_POLICY, pageId: 'refund-policy' },
];

const publicRoutes: RouteObject[] = [
  {
    index: true,
    handle: handle({ title: 'Home', fullBleed: true }),
    lazy: async () => ({ Component: (await import('./pages/LandingPage')).LandingPage }),
  },
  {
    path: ROUTES.ABOUT,
    handle: handle({ title: 'About the program', fullBleed: true }),
    lazy: async () => ({ Component: (await import('./pages/ProgramPages')).AboutPage }),
  },
  {
    path: ROUTES.EXAM_LEVELS,
    handle: handle({ title: 'Exam levels', fullBleed: true }),
    lazy: async () => ({ Component: (await import('./pages/ProgramPages')).ExamLevelsPage }),
  },
  {
    path: ROUTES.ELIGIBILITY,
    handle: handle({ title: 'Eligibility checker', fullBleed: true }),
    lazy: async () => ({ Component: (await import('./pages/ProgramPages')).EligibilityPage }),
  },
  {
    path: ROUTES.EXAM_CALENDAR,
    handle: handle({ title: 'Exam calendar', fullBleed: true }),
    lazy: async () => ({ Component: (await import('./pages/ProgramPages')).ExamCalendarPage }),
  },
  {
    path: ROUTES.CONTACT,
    handle: handle({ title: 'Contact us', fullBleed: true }),
    lazy: async () => ({ Component: (await import('./contact/ContactPage')).ContactPage }),
  },
  ...INFO_ROUTES.map(({ path, pageId }): RouteObject => ({
    path,
    handle: handle({ title: INFO_PAGES[pageId].title }),
    lazy: async () => {
      const { InfoPage } = await import('./pages/InfoPage');
      return { element: <InfoPage pageId={pageId} /> };
    },
  })),
];

/**
 * Public website (OES-2): landing, program information, exam calendar, eligibility checker,
 * contact / enquiry form and legal pages. No sign-in needed.
 */
export const publicSiteModule: FeatureModule = {
  id: 'public-site',
  routes: [],
  publicRoutes,
};
