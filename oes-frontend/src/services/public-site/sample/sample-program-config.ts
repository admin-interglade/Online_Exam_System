/*
 * SAMPLE PROGRAM CONFIGURATION — NOT REAL DATA.
 *
 * Stands in for the OES configuration the backend will own (exam schedules, categories,
 * eligibility thresholds) while the public endpoints are unconfirmed. It is only loaded when
 * VITE_PUBLIC_SAMPLE_DATA=true, and the UI labels everything it serves as sample data.
 * Edit the values below freely to preview different scenarios; React code never reads them.
 */

export interface SampleCategoryRule {
  id: string;
  name: string;
  description: string;
  /** Grade ids this category covers. */
  gradeIds: readonly string[];
  /** Inclusive age range in completed years, measured on the reference date. */
  minAge: number;
  maxAge: number;
}

export interface SampleExam {
  id: string;
  name: string;
  levelId: string;
  /** Category ids; empty means every category may enter. */
  categoryIds: readonly string[];
  timeZone: string;
  /** UTC offset matching `timeZone` for the sample instants, e.g. "+05:30". */
  utcOffset: string;
  /** Days from today; `null` registration opening means "not configured". */
  registrationOpensInDays: number | null;
  registrationClosesInDays: number;
  examStartsInDays: number;
  examDurationDays: number;
  /** Only `self-service` lets visitors register from the public site. */
  registrationWorkflow: 'self-service' | 'school-nominated';
  published: boolean;
}

export const SAMPLE_LEVELS = [
  { id: 'level-1', name: 'Level 1' },
  { id: 'level-2', name: 'Level 2' },
  { id: 'level-3', name: 'Level 3' },
] as const;

export const SAMPLE_GRADES = Array.from({ length: 12 }, (_, index) => ({
  id: `grade-${index + 1}`,
  name: `Grade ${index + 1}`,
}));

export const SAMPLE_CATEGORY_RULES: readonly SampleCategoryRule[] = [
  {
    id: 'cat-a',
    name: 'Category A · Junior',
    description: 'For younger primary students in grades 3 and 4.',
    gradeIds: ['grade-3', 'grade-4'],
    minAge: 7,
    maxAge: 10,
  },
  {
    id: 'cat-b',
    name: 'Category B · Intermediate',
    description: 'For upper primary students in grades 5 and 6.',
    gradeIds: ['grade-5', 'grade-6'],
    minAge: 9,
    maxAge: 12,
  },
  {
    id: 'cat-c',
    name: 'Category C · Senior',
    description: 'For middle school students in grades 7 and 8.',
    gradeIds: ['grade-7', 'grade-8'],
    minAge: 11,
    maxAge: 14,
  },
  {
    id: 'cat-d',
    name: 'Category D · Advanced',
    description: 'For secondary students in grades 9 and 10.',
    gradeIds: ['grade-9', 'grade-10'],
    minAge: 13,
    maxAge: 16,
  },
];

export const SAMPLE_EXAMS: readonly SampleExam[] = [
  {
    id: 'exam-l1-spring',
    name: 'Level 1 Qualifier · Spring session',
    levelId: 'level-1',
    categoryIds: [],
    timeZone: 'Asia/Kolkata',
    utcOffset: '+05:30',
    registrationOpensInDays: -14,
    registrationClosesInDays: 12,
    examStartsInDays: 26,
    examDurationDays: 2,
    registrationWorkflow: 'self-service',
    published: true,
  },
  {
    id: 'exam-l1-autumn',
    name: 'Level 1 Qualifier · Autumn session',
    levelId: 'level-1',
    categoryIds: [],
    timeZone: 'Asia/Kolkata',
    utcOffset: '+05:30',
    registrationOpensInDays: -60,
    registrationClosesInDays: -3,
    examStartsInDays: 4,
    examDurationDays: 1,
    registrationWorkflow: 'self-service',
    published: true,
  },
  {
    id: 'exam-l2-online',
    name: 'Level 2 · Online round',
    levelId: 'level-2',
    categoryIds: ['cat-b', 'cat-c', 'cat-d'],
    timeZone: 'UTC',
    utcOffset: 'Z',
    registrationOpensInDays: 20,
    registrationClosesInDays: 45,
    examStartsInDays: 62,
    examDurationDays: 1,
    registrationWorkflow: 'self-service',
    published: true,
  },
  {
    id: 'exam-l3-final',
    name: 'Level 3 · National final (in person)',
    levelId: 'level-3',
    categoryIds: ['cat-c', 'cat-d'],
    timeZone: 'Asia/Kolkata',
    utcOffset: '+05:30',
    registrationOpensInDays: null,
    registrationClosesInDays: 70,
    examStartsInDays: 95,
    examDurationDays: 2,
    registrationWorkflow: 'school-nominated',
    published: true,
  },
  {
    id: 'exam-l1-pilot',
    name: 'Level 1 Qualifier · Pilot session',
    levelId: 'level-1',
    categoryIds: ['cat-a', 'cat-b'],
    timeZone: 'Asia/Kolkata',
    utcOffset: '+05:30',
    registrationOpensInDays: -90,
    registrationClosesInDays: -45,
    examStartsInDays: -30,
    examDurationDays: 1,
    registrationWorkflow: 'self-service',
    published: true,
  },
  {
    // Unpublished: must never appear on the public site.
    id: 'exam-draft',
    name: 'Draft · Winter invitational',
    levelId: 'level-2',
    categoryIds: [],
    timeZone: 'Asia/Kolkata',
    utcOffset: '+05:30',
    registrationOpensInDays: 5,
    registrationClosesInDays: 30,
    examStartsInDays: 40,
    examDurationDays: 1,
    registrationWorkflow: 'self-service',
    published: false,
  },
];

/** Simulated network latency, so loading states are visible while previewing. */
export const SAMPLE_LATENCY_MS = 450;
