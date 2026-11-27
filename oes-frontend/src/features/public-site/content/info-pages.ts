import { type InfoPageId } from '../types';

export interface InfoPageContent {
  title: string;
  description: string;
  /** Shown until the approved content source (OES-30) publishes this page. */
  unavailableTitle: string;
  unavailableText: string;
}

const NOT_YET_PUBLISHED = 'This information is not published yet. Please check back soon.';

/**
 * Public information pages (OES-30). Their body content must come from the approved content
 * source (CMS/content API, still to be decided), so these pages show only a title, summary and
 * a "not published yet" state until that source exists. Do not hardcode policy text here.
 */
export const INFO_PAGES: Record<InfoPageId, InfoPageContent> = {
  faq: {
    title: 'Frequently asked questions',
    description:
      'Answers about registration, fees, practice tests, exam levels, results and certificates.',
    unavailableTitle: 'No FAQs are currently available.',
    unavailableText: NOT_YET_PUBLISHED,
  },
  'exam-rules': {
    title: 'Exam rules',
    description:
      'General rules, proctoring requirements, student conduct and the rules for each level.',
    unavailableTitle: 'Exam rules coming soon',
    unavailableText: NOT_YET_PUBLISHED,
  },
  contact: {
    title: 'Contact us',
    description: 'Questions about the program, registration or results? We are here to help.',
    unavailableTitle: 'Contact details coming soon',
    unavailableText: 'Contact details for the program office will be published here.',
  },
  terms: {
    title: 'Terms & conditions',
    description: 'The terms that apply to registration, participation, accounts and results.',
    unavailableTitle: 'Terms & conditions coming soon',
    unavailableText: NOT_YET_PUBLISHED,
  },
  'privacy-policy': {
    title: 'Privacy policy',
    description:
      'How student information is collected, used, stored and protected, including for minors.',
    unavailableTitle: 'Privacy policy coming soon',
    unavailableText: NOT_YET_PUBLISHED,
  },
  'refund-policy': {
    title: 'Refund policy',
    description: 'When registration fees can be refunded, and how refunds are processed.',
    unavailableTitle: 'Refund policy coming soon',
    unavailableText: NOT_YET_PUBLISHED,
  },
};
