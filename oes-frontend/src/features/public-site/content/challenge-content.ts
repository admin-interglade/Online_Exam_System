import {
  Calculator,
  Crown,
  FileText,
  Gamepad2,
  type LucideIcon,
  Medal,
  Target,
  Trophy,
  Zap,
} from 'lucide-react';

/*
 * Landing page copy (Figma "online-exam-portal", 01 Landing).
 *
 * PLACEHOLDER CONTENT. The rounds, numbers, dates and offers below come straight from the
 * design. In the product they are set by the admin, so this file must be replaced by data from
 * the configuration service once those endpoints exist. Keep every landing string here so the
 * swap touches one file.
 */

export const HERO_CONTENT = {
  badge: 'Kids Mathematics Arena',
  headlineLead: ['Think Fast.', 'Solve Smart.'],
  headlineAccent: 'Rise Through the Challenge.',
  valueProposition:
    'Test your mathematics superpowers! Journey through 7 fun levels, unlock awesome badges, and climb to the top of the leaderboard!',
  questionCard: { round: 'Round 2 • Q7', xp: '14 XP', question: '48 ÷ 6 = ?' },
  highScore: { label: 'High score', value: '72', unit: 'pts' },
} as const;

/**
 * Early-bird offer banner. Hidden (`enabled: false`) until the backend publishes offers:
 * a discount must never be advertised from hardcoded copy.
 */
export const EARLY_BIRD_OFFER = {
  enabled: false as boolean,
  tag: 'Early bird special',
  title: 'Ready for the Great Math Quest?',
  description: 'Register now to reserve your spot & receive bonus practice tests!',
  discount: '20%',
  cta: 'Claim 20% Discount',
  deadline: 'Offer ends 1 October',
};

export type StageTone = 'green' | 'blue' | 'violet' | 'gold';

export interface ChallengeStage {
  id: string;
  marker: string;
  eyebrow: string;
  title: string;
  body: string;
  focus: string;
  tag: string;
  icon: LucideIcon;
  tone: StageTone;
}

export const CHALLENGE_STAGES: readonly ChallengeStage[] = [
  {
    id: 'round-1',
    marker: '01',
    eyebrow: 'Round 1',
    title: 'The Warm-Up',
    body: 'Start your mathematics journey, test speed & fundamentals with fast-paced mental math.',
    focus: 'Core Concepts',
    tag: 'Stage 1',
    icon: Target,
    tone: 'green',
  },
  {
    id: 'round-2',
    marker: '02',
    eyebrow: 'Round 2',
    title: 'Level Up',
    body: 'Challenging multi-step problem solving with tricky logic puzzles and patterns.',
    focus: 'Problem Solving',
    tag: 'Stage 2',
    icon: Zap,
    tone: 'blue',
  },
  {
    id: 'final',
    marker: '03',
    eyebrow: 'Final stage',
    title: 'The Ultimate Challenge',
    body: 'Olympiad-tier mathematics questions curated to test deep analytical mastery.',
    focus: 'Grand Finale',
    tag: 'Stage 3',
    icon: Crown,
    tone: 'violet',
  },
  {
    id: 'champion',
    marker: '',
    eyebrow: 'Champion',
    title: 'National Champion / Winner',
    body: 'Reach the top of the leaderboard and claim distinction awards and medals.',
    focus: 'Podium Glory',
    tag: 'Podium',
    icon: Medal,
    tone: 'gold',
  },
];

export type StatTone = 'cyan' | 'amber' | 'green' | 'pink';

export interface ChallengeStat {
  id: string;
  value: string;
  unit?: string;
  label: string;
  tone: StatTone;
  /** 0–1: draws a small progress bar under the label. */
  progress?: number;
}

export const CHALLENGE_STATS: readonly ChallengeStat[] = [
  { id: 'levels', value: '07', label: 'Levels', tone: 'cyan' },
  { id: 'attempts', value: '05', label: 'Attempts / level', tone: 'amber' },
  { id: 'questions', value: '12', label: 'Questions', tone: 'green' },
  { id: 'time', value: '180', unit: 's', label: 'Per attempt', tone: 'pink', progress: 0.7 },
];

export interface LeaderboardRow {
  rank: number;
  name: string;
  points: number;
  note?: string;
}

/**
 * Demo rows only, shown blurred: the live leaderboard opens with the competition. The opening
 * date is not content: it comes from the published exam schedules (leaderboard-model.ts).
 */
export const LEADERBOARD_PREVIEW = {
  opensLabel: 'Live leaderboard',
  rows: [
    { rank: 1, name: 'Meera', points: 96, note: 'Rank #1 Champion' },
    { rank: 2, name: 'Kian', points: 94 },
    { rank: 3, name: 'Aryan', points: 92 },
    { rank: 4, name: 'Ananya', points: 89 },
    { rank: 5, name: 'Vihaan', points: 87 },
  ] satisfies LeaderboardRow[],
};

export type StepTone = 'blue' | 'pink' | 'amber' | 'violet';

export interface HowItWorksStep {
  id: string;
  step: string;
  title: string;
  body: string;
  icon: LucideIcon;
  tone: StepTone;
}

export const HOW_IT_WORKS: readonly HowItWorksStep[] = [
  {
    id: 'play',
    step: 'Step 01',
    title: 'Play Quizzes',
    body: 'Jump into quick, bite-sized fun math challenges and discover your strengths.',
    icon: Gamepad2,
    tone: 'blue',
  },
  {
    id: 'level-up',
    step: 'Step 02',
    title: 'Level Up',
    body: 'Unlock full practice mock rounds after quick student sign-in.',
    icon: Calculator,
    tone: 'pink',
  },
  {
    id: 'enter',
    step: 'Step 03',
    title: 'Official Entry',
    body: 'Enter the official competition with early bird discounts.',
    icon: FileText,
    tone: 'amber',
  },
  {
    id: 'celebrate',
    step: 'Step 04',
    title: 'Win & Celebrate',
    body: 'Rise through the stages, score high, and take home top certificates!',
    icon: Trophy,
    tone: 'violet',
  },
];

export const FINAL_CTA = {
  badge: 'Join Thousands of Young Math Wizards!',
  title: 'Ready to Take the Challenge?',
  body: [
    'Every great mathematician started with a single puzzle.',
    'Take your first quiz now and surprise yourself!',
  ],
} as const;

/** Small print shown under configurable sections. */
export const ADMIN_NOTES = {
  stages:
    'Rounds and their names are set by the admin. This is an explanation of how the competition works, not results.',
  stats: 'The challenge — with progressive difficulty and marks. Numbers are set by the admin.',
  footer: 'Dates, rounds, fees and offers are configured by the admin.',
} as const;
