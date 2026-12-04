/*
 * Student dashboard copy (Figma "online-exam-portal", Student Dashboard).
 *
 * PLACEHOLDER CONTENT. The topics, challenge numbers and exam-format rules below come straight
 * from the design. In the product they are set by the admin, so this file must be replaced by
 * data from the configuration service once those endpoints exist. Nothing here is student data:
 * every status, score, rank, date and limit on the page comes from `GET /student/dashboard`.
 */

export const WELCOME = {
  eyebrow: 'Your mathematics arena',
  subtitle: 'Think fast, solve smart and climb the leaderboard.',
} as const;

/** Decorative sample question shown beside the competition banner (not a real exam). */
export const SAMPLE_QUESTION = {
  label: 'Official examination',
  progress: 'Question 7 of 12',
  difficulty: 'Medium · +14',
  question: '48 ÷ 6 = ?',
  answer: '8',
  timer: '02:18',
  answered: 7,
  total: 12,
  footnoteLeft: 'One question at a time',
  footnoteRight: '180 seconds total',
} as const;

export type TopicTone = 'blue' | 'green' | 'violet' | 'amber' | 'pink';

export const PRACTICE_TOPICS: readonly {
  id: string;
  symbol: string;
  label: string;
  tone: TopicTone;
}[] = [
  { id: 'addition', symbol: '+', label: 'Addition', tone: 'blue' },
  { id: 'subtraction', symbol: '−', label: 'Subtraction', tone: 'green' },
  { id: 'multiplication', symbol: '×', label: 'Multiplication', tone: 'violet' },
  { id: 'division', symbol: '÷', label: 'Division', tone: 'amber' },
  { id: 'fractions', symbol: '½', label: 'Fractions', tone: 'green' },
  { id: 'percentages', symbol: '%', label: 'Percentages', tone: 'pink' },
];

/** Practice format chips (admin-configured in the product). */
export const PRACTICE_FORMAT = ['10 Questions', '180 seconds'] as const;

export type ChallengeTone = 'violet' | 'indigo' | 'teal' | 'orange';

export const CHALLENGE_NUMBERS: readonly {
  id: string;
  eyebrow: string;
  value: string;
  unit?: string;
  label: string;
  hint: string;
  tone: ChallengeTone;
}[] = [
  {
    id: 'levels',
    eyebrow: 'Levels',
    value: '07',
    label: 'Mathematics Topics',
    hint: 'From Addition to Logic',
    tone: 'violet',
  },
  {
    id: 'attempts',
    eyebrow: 'Attempts',
    value: '05',
    label: 'Attempts per Level',
    hint: 'Your best score is kept',
    tone: 'indigo',
  },
  {
    id: 'questions',
    eyebrow: 'Questions',
    value: '10',
    label: 'Questions per Attempt',
    hint: 'Marks rise from 2 to 24',
    tone: 'teal',
  },
  {
    id: 'time',
    eyebrow: 'Time',
    value: '180',
    unit: 's',
    label: 'Total Time Window',
    hint: 'One countdown for the whole attempt',
    tone: 'orange',
  },
];

export const EXAM_FORMAT = {
  eyebrow: 'Strict exam format',
  title: 'One question at a time. 180 seconds for the whole attempt.',
  body: 'Type your answer and press Next. There is no skipping, no going back and no multiple choice. When the clock reaches 00:00 your attempt is submitted automatically.',
  rules: ['Typed answers', 'No skipping', 'Auto-submit at 00:00'],
  sample: [
    { id: 'q1', label: 'Q1', question: '48 + 27 = ?', state: 'Answered · 75 typed', tone: 'done' },
    { id: 'q2', label: 'Q2', question: '96 − 38 = ?', state: 'Typing…', tone: 'active' },
    { id: 'q3', label: 'Q3', question: '14 × 6 = ?', state: 'Up next', tone: 'next' },
  ],
} as const;

export type JourneyTone = 'blue' | 'violet' | 'amber';

export const JOURNEY_STEPS: readonly {
  id: string;
  title: string;
  emoji: string;
  body: string;
  tone: JourneyTone;
}[] = [
  {
    id: 'practise',
    title: 'Practise',
    emoji: '📝',
    body: 'Build stamina and speed with timed mock exams anytime. Zero pressure and instant answer explanations.',
    tone: 'blue',
  },
  {
    id: 'register',
    title: 'Register',
    emoji: '🎟️',
    body: 'Sign up for the official national challenge round when registration windows open with your school or independently.',
    tone: 'violet',
  },
  {
    id: 'compete',
    title: 'Compete',
    emoji: '🏆',
    body: 'Take your official 12-question timed exam during the event window to earn your certified achievement award.',
    tone: 'amber',
  },
];

export const FINAL_BANNER = {
  badge: 'National Mathematics Competition',
  title: ['Every Great Mathematician', 'Started with a Single Puzzle.'],
  body: 'Keep your momentum going. A Practice Examination before your next official attempt could be the difference that puts you on the podium.',
  cta: 'Practice an Examination',
} as const;
