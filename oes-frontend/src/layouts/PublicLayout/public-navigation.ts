import { FREE_QUIZ_ENTRY, ROUTES } from '@/app/routes/paths';

export interface PublicLink {
  label: string;
  to: string;
  /** Highlight only on an exact path match (e.g. Home). */
  end?: boolean;
  /** `false`: never shown as the current page (aliases and in-page anchors). */
  highlight?: boolean;
}

export interface PublicLinkGroup {
  title: string;
  links: readonly PublicLink[];
}

/** Primary links in the public header (Figma 01 Landing). */
export const PUBLIC_HEADER_LINKS: readonly PublicLink[] = [
  { label: 'Home', to: ROUTES.HOME, end: true },
  { label: 'Play Quiz', to: FREE_QUIZ_ENTRY, highlight: false },
  { label: 'How It Works', to: `${ROUTES.HOME}#how-it-works`, highlight: false },
  { label: 'Register', to: ROUTES.REGISTER },
];

/** Footer link groups: program information, help and legal. */
export const PUBLIC_FOOTER_GROUPS: readonly PublicLinkGroup[] = [
  {
    title: 'Program',
    links: [
      { label: 'About the program', to: ROUTES.ABOUT },
      { label: 'Exam levels', to: ROUTES.EXAM_LEVELS },
      { label: 'Exam calendar', to: ROUTES.EXAM_CALENDAR },
      { label: 'Eligibility checker', to: ROUTES.ELIGIBILITY },
      { label: 'Exam rules', to: ROUTES.EXAM_RULES },
    ],
  },
  {
    title: 'Help',
    links: [
      { label: 'FAQ', to: ROUTES.FAQ },
      { label: 'Contact us', to: ROUTES.CONTACT },
    ],
  },
  {
    title: 'Legal',
    links: [
      { label: 'Terms & conditions', to: ROUTES.TERMS },
      { label: 'Privacy policy', to: ROUTES.PRIVACY_POLICY },
      { label: 'Refund policy', to: ROUTES.REFUND_POLICY },
    ],
  },
];
