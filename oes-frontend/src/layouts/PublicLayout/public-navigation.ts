import { ROUTES } from '@/app/routes/paths';

export interface PublicLink {
  label: string;
  to: string;
}

export interface PublicLinkGroup {
  title: string;
  links: readonly PublicLink[];
}

/** Primary links in the public header. */
export const PUBLIC_HEADER_LINKS: readonly PublicLink[] = [
  { label: 'About', to: ROUTES.ABOUT },
  { label: 'Exam levels', to: ROUTES.EXAM_LEVELS },
  { label: 'Exam calendar', to: ROUTES.EXAM_CALENDAR },
  { label: 'Eligibility', to: ROUTES.ELIGIBILITY },
  { label: 'FAQ', to: ROUTES.FAQ },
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
