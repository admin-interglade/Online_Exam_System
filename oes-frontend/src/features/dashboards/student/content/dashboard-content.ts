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
    value: '12',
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

/** Greeting under "Welcome back" in the enrolled layout, by exam window. */
export const ENROLLED_WELCOME = {
  NONE: 'You are registered. Keep practising while you wait for the next round.',
  NOT_OPEN: 'You are registered! Keep practising so you are at your best when it opens.',
  OPEN: 'The competition is live! Keep going and show what you can do!',
  CLOSED: 'This round has closed. Well done for taking part!',
} as const;

export type RoundTone = 'teal' | 'blue' | 'violet' | 'gold';

/** "Your Journey to the Top" for enrolled students: the competition rounds. */
export const JOURNEY_ROUNDS: readonly {
  id: string;
  marker: string;
  eyebrow: string;
  title: string;
  emoji: string;
  body: string;
  focus: string;
  stage: string;
  tone: RoundTone;
}[] = [
  {
    id: 'round-1',
    marker: '01',
    eyebrow: 'Round 1',
    title: 'The Warm-Up',
    emoji: '🎯',
    body: 'Start your mathematics journey: test speed and fundamentals with fast-paced mental math.',
    focus: 'Core Concepts',
    stage: 'Stage 1',
    tone: 'teal',
  },
  {
    id: 'round-2',
    marker: '02',
    eyebrow: 'Round 2',
    title: 'Level Up',
    emoji: '⚡',
    body: 'Challenging multi-step problem solving with tricky logic puzzles and patterns.',
    focus: 'Problem Solving',
    stage: 'Stage 2',
    tone: 'blue',
  },
  {
    id: 'final',
    marker: '03',
    eyebrow: 'Final Stage',
    title: 'The Ultimate Challenge',
    emoji: '👑',
    body: 'Olympiad-tier mathematics questions curated to test deep analytical mastery.',
    focus: 'Grand Finale',
    stage: 'Stage 3',
    tone: 'violet',
  },
  {
    id: 'champion',
    marker: '🏆',
    eyebrow: 'Champion',
    title: 'National Champion / Winner',
    emoji: '🥇',
    body: 'Reach the top of the leaderboard and claim distinction awards and medals.',
    focus: 'Podium Glory',
    stage: 'Podium',
    tone: 'gold',
  },
];

/** "Your Math Levels": the mathematics topics (admin-configured in the product). */
export const MATH_LEVELS: readonly {
  id: string;
  symbol: string;
  title: string;
  description: string;
  tone: TopicTone;
}[] = [
  {
    id: 'addition',
    symbol: '+',
    title: 'Level 1: Addition',
    description: 'Multi-digit regrouping, speed mental sums',
    tone: 'blue',
  },
  {
    id: 'subtraction',
    symbol: '−',
    title: 'Level 2: Subtraction',
    description: 'Difference estimation, inverse operation puzzles',
    tone: 'green',
  },
  {
    id: 'multiplication',
    symbol: '×',
    title: 'Level 3: Multiplication',
    description: 'Factoring tables, 2-digit rapid products',
    tone: 'violet',
  },
  {
    id: 'division',
    symbol: '÷',
    title: 'Level 4: Division',
    description: 'Remainders, divisibility rules, quotient speed',
    tone: 'amber',
  },
  {
    id: 'fractions',
    symbol: '½',
    title: 'Level 5: Fractions',
    description: 'Equivalent fractions, denominators, reduction',
    tone: 'green',
  },
  {
    id: 'geometry',
    symbol: '△',
    title: 'Level 6: Geometry',
    description: 'Perimeter, coordinate planes, spatial angles',
    tone: 'pink',
  },
  {
    id: 'logic',
    symbol: 'Σ',
    title: 'Level 7: Logical Mathematics & Patterns',
    description: 'Sequencing puzzles, missing operators and Olympiad-style patterns.',
    tone: 'violet',
  },
];

export const FINAL_BANNER = {
  badge: 'National Mathematics Competition',
  title: ['Every Great Mathematician', 'Started with a Single Puzzle.'],
  body: 'Keep your momentum going. A Practice Examination before your next official attempt could be the difference that puts you on the podium.',
  cta: 'Practice an Examination',
} as const;
