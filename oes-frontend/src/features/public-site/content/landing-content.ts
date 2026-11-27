import {
  Award,
  BarChart3,
  Building2,
  ClipboardCheck,
  Compass,
  GraduationCap,
  type LucideIcon,
  MapPin,
  Monitor,
  Target,
  Trophy,
} from 'lucide-react';

import { type FeatureGridItem } from '@/components/marketing/FeatureGrid';

/*
 * Landing page copy (OES-29).
 *
 * INTERIM CONTENT — PENDING APPROVAL. Facts about the levels come from the OES-29 ticket.
 * Everything else is neutral placeholder copy. It must be reviewed by the program owners
 * and later moved to the approved content source (OES-30) so admins can edit it.
 * Configurable values (fee, categories, pass marks, practice limits) are deliberately NOT
 * written here: they come from the backend.
 */

export const HERO_CONTENT = {
  eyebrow: 'School examination program',
  headline: 'Discover how far your knowledge can take you',
  valueProposition:
    'A three-level exam program for school students: start online, rise through the rounds and earn a certificate along the way.',
  stats: [
    { value: '3', label: 'Progressive levels' },
    { value: '7 × 5', label: 'Level 1 sections × questions' },
    { value: 'Online', label: 'Levels 1 and 2, from home' },
  ],
} as const;

export const ABOUT_PILLARS: readonly FeatureGridItem[] = [
  {
    icon: Compass,
    title: 'What it is',
    body: 'A structured examination in three levels. It begins online and ends with an in-person final round for the strongest performers.',
  },
  {
    icon: Building2,
    title: 'Who runs it',
    body: 'A central organization runs the program with participating schools. The schools help register their students and support them through each round.',
  },
  {
    icon: Target,
    title: 'Why it exists',
    body: 'To recognise talent early, give every student a fair benchmark and encourage steady learning through regular practice.',
  },
];

export interface ExamLevel {
  id: string;
  level: string;
  title: string;
  mode: 'Online' | 'In person';
  icon: LucideIcon;
  summary: string;
  facts: readonly string[];
  access: string;
}

export const EXAM_LEVELS: readonly ExamLevel[] = [
  {
    id: 'level-1',
    level: 'Level 1',
    title: 'Foundation round',
    mode: 'Online',
    icon: Monitor,
    summary: 'Your starting point. Take the exam online from wherever you are.',
    facts: ['7 sections', '5 questions in each section', 'Taken online'],
    access: 'Open to every registered student',
  },
  {
    id: 'level-2',
    level: 'Level 2',
    title: 'Advanced round',
    mode: 'Online',
    icon: GraduationCap,
    summary: 'A tougher, advanced online paper for students who stood out in Level 1.',
    facts: ['Advanced questions', 'Taken online'],
    access: 'Only for Level 1 qualifiers',
  },
  {
    id: 'level-3',
    level: 'Level 3',
    title: 'Final round',
    mode: 'In person',
    icon: MapPin,
    summary: 'The final round, held in person at a designated exam venue.',
    facts: ['Held in person', 'At a designated venue'],
    access: 'Only for Level 2 qualifiers',
  },
];

/** How category assignment works (OES-39). The actual rules come from the backend. */
export const CATEGORY_STEPS: readonly string[] = [
  'You enter your date of birth and current grade when you register.',
  'Your age is worked out on the program’s cut-off date, not on the day you register.',
  'You are placed in the matching age and grade category automatically.',
];

export const BENEFITS: readonly FeatureGridItem[] = [
  {
    icon: ClipboardCheck,
    title: 'Practice tests',
    body: 'Warm up with practice tests in the same format as the real exam, so exam day holds no surprises.',
  },
  {
    icon: Award,
    title: 'Certificates',
    body: 'Earn a certificate that recognises your achievement at each level you complete.',
  },
  {
    icon: Trophy,
    title: 'Leaderboards',
    body: 'See how you rank against students in your category and track your climb.',
  },
  {
    icon: BarChart3,
    title: 'Detailed results',
    body: 'Get clear results that show your strengths and the areas to work on next.',
  },
];

export interface Testimonial {
  id: string;
  quote: string;
  attribution: string;
}

/**
 * SAMPLE CONTENT. Replace these with approved quotes, used with consent, before launch.
 * While `SOCIAL_PROOF_IS_SAMPLE` is true the page labels the section as sample content so
 * that nobody reads these as real endorsements.
 */
export const SOCIAL_PROOF_IS_SAMPLE: boolean = true;

export const TESTIMONIALS: readonly Testimonial[] = [
  {
    id: 'sample-1',
    quote:
      'The practice tests made the real exam feel familiar. I knew exactly what to expect in every section.',
    attribution: 'Student, Grade 7 (sample)',
  },
  {
    id: 'sample-2',
    quote:
      'The results showed us exactly where our child needed help. It made our conversations about studying much easier.',
    attribution: 'Parent (sample)',
  },
  {
    id: 'sample-3',
    quote: 'Reaching the in-person final round was the proudest moment of my school year so far.',
    attribution: 'Student, Grade 9 (sample)',
  },
];

export interface PartnerSchool {
  id: string;
  name: string;
  /** Approved logo URL. Without one the tile shows the school's initials. */
  logoSrc?: string;
}

/** SAMPLE CONTENT. Replace with approved partner schools and their logos. */
export const PARTNER_SCHOOLS: readonly PartnerSchool[] = [
  { id: 'sample-a', name: 'Partner School A' },
  { id: 'sample-b', name: 'Partner School B' },
  { id: 'sample-c', name: 'Partner School C' },
  { id: 'sample-d', name: 'Partner School D' },
  { id: 'sample-e', name: 'Partner School E' },
  { id: 'sample-f', name: 'Partner School F' },
];
