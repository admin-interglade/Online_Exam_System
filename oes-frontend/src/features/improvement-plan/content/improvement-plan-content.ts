/**
 * All student-facing copy of the improvement plan. The tone is supportive and improvement-focused:
 * never "failed", "poor" or "weak" (a test scans this file for them).
 */
export const PLAN_CONTENT = {
  navLabel: 'My improvement plan',
  pageTitle: 'My improvement plan',
  loading: 'Loading your improvement plan',
  loadError: {
    title: 'Your plan could not be loaded',
    message: 'This is on our side. Please try again in a moment.',
  },
  planNotFound: {
    title: 'That plan is not available',
    message: 'It may belong to someone else or no longer exist. Your current plan is just below.',
    action: 'Go to my current plan',
  },
  qualified: {
    title: "You're on to Level 2",
    message:
      'Congratulations! You qualified, so there is no improvement plan to follow. Your Level 2 page has everything you need next.',
    action: 'Go to Level 2',
  },
  notYet: {
    title: 'Your plan will appear after results are published',
    message:
      'Once your Level 1 result is published, we will build a plan around the topics where focused practice can help most. Check back soon.',
  },
  notLevelOne: {
    title: 'Improvement plans are part of Level 1',
    message: 'When a Level 1 result is published for you, your plan will appear here.',
  },
  header: {
    version: (version: number) => `Plan ${String(version)}`,
    generated: (date: string) => `Created ${date}`,
    refreshed: (date: string) => `Last updated ${date}`,
    notRefreshed: 'Not updated yet',
    olderPlan: 'You are looking at an earlier plan. It is read-only.',
    backToCurrent: 'Go to my current plan',
    statusLabel: {
      ACTIVE: 'Active',
      COMPLETED: 'Completed',
      SUPERSEDED: 'Replaced by a newer plan',
      CANCELLED: 'Closed',
    },
  },
  refresh: {
    label: 'Refresh my plan',
    busy: 'Refreshing',
    updated: 'Your plan is up to date with your latest practice.',
    nothingNew: 'Nothing new yet. Finish a practice test or a material, then refresh again.',
    failed: 'We could not refresh your plan just now. Please try again.',
    notActive: 'Only your current plan can be refreshed.',
  },
  score: {
    label: 'Your Level 1 score',
    target: 'Your target',
  },
  progress: {
    title: 'Your progress',
    overall: 'Overall progress',
    materials: 'Study materials',
    practice: 'Practice tests',
    topics: 'Topic improvement',
    text: (name: string, percent: number) => `${name}: ${String(percent)} percent`,
    detail: {
      materials: (done: number, total: number) =>
        `${String(done)} of ${String(total)} materials completed`,
      practice: (done: number, total: number) =>
        `${String(done)} of ${String(total)} practice tests completed`,
    },
    bands: {
      start: 'Your plan is ready. Pick one topic and take the first step today.',
      early: 'Great start. Every step you take builds your confidence.',
      mid: "You're making real progress. Keep the momentum going.",
      high: "Amazing effort! You're nearly there and ready to shine.",
    },
  },
  strengths: {
    title: 'Where you are already strong',
    score: (name: string, percent: number) => `${name}: ${String(percent)} percent`,
  },
  topics: {
    title: 'Topics to improve',
    empty: 'No topics to strengthen right now. Well done!',
    previous: 'Where you started',
    target: 'Target',
    current: 'Latest practice',
    noCurrent: 'No practice yet',
    progress: 'Progress',
    materials: (count: number) => `${String(count)} ${count === 1 ? 'material' : 'materials'}`,
    tests: (count: number) =>
      `${String(count)} ${count === 1 ? 'practice test' : 'practice tests'}`,
    priority: { HIGH: 'Start here', MEDIUM: 'Next up' },
    achieved: 'Target reached. Brilliant work!',
    achievedBadge: 'Achieved',
    inProgress: 'In progress',
    unmapped: 'Some topics are not linked to study materials yet. Practice tests still help.',
  },
  materials: {
    title: 'Recommended study materials',
    empty: 'Study materials for your topics will appear here soon.',
    open: 'Open',
    continue: 'Continue',
    review: 'Review again',
    markDone: 'Mark as done',
    markDoneBusy: 'Saving',
    markDoneHint: 'Open the material first, then you can mark it as done.',
    done: 'Completed',
    state: {
      NOT_STARTED: 'Not started',
      STARTED: 'In progress',
      COMPLETED: 'Completed',
    },
    marked: 'Nicely done. That material is marked as complete.',
    notEligible:
      'Almost there. Spend a little more time with this material, then try marking it as done again.',
    activityFailed: 'We could not save that just now. Please try again.',
    noAccess: 'This material is shown on your plan; ask your teacher if it does not open.',
  },
  practice: {
    title: 'Practice tests',
    empty: 'Practice tests for your topics will appear here soon.',
    questions: (count: number) => `${String(count)} ${count === 1 ? 'question' : 'questions'}`,
    minutes: (count: number) => `${String(count)} min`,
    best: (score: string) => `Best score ${score}`,
    noBest: 'No score yet',
    attempts: (count: number) => `${String(count)} ${count === 1 ? 'attempt' : 'attempts'}`,
    start: 'Start practice',
    continue: 'Continue practice',
    again: 'Practice again',
    busy: 'Starting',
    notAvailable:
      'This practice test is not available right now. Try refreshing your plan, or choose another one.',
    dailyLimit: "You've reached today's practice limit. Come back tomorrow, fresh and ready.",
    startFailed: 'We could not start the practice test. Please try again.',
    planNotActive: 'Practice is available for your current plan.',
    difficulty: { EASY: 'Easy', MEDIUM: 'Medium', HARD: 'Challenging' },
  },
  trend: {
    title: 'Recent practice performance',
    empty: 'Finish a practice test and your scores will appear here.',
    loadError: 'Your practice scores could not be loaded.',
    chartTitle: (topic: string) => `${topic}: practice scores`,
    valueLabel: 'Score',
    improvement: (points: number) =>
      points > 0
        ? `You have improved by ${String(points)} points since your first practice. Keep going!`
        : 'Keep practising: steady effort shows up in your scores.',
  },
  reattempt: {
    title: 'Getting ready for your next attempt',
    possible: 'A Level 1 exam is open for you to register for when you feel ready.',
    possibleWhen: (date: string) => `Next exam starts ${date}.`,
    notYet: 'There is no new Level 1 exam scheduled yet. Keep practising; we will let you know.',
    link: 'See my exam options',
  },
  history: {
    title: 'Your earlier plans',
    label: (version: number) => `Plan ${String(version)}`,
    detail: (date: string, progress: number) => `${date} · ${String(progress)}% complete`,
    current: 'Current',
  },
  card: {
    title: 'Your improvement plan is ready',
    message: 'Focused practice on a few topics can help you grow. See your plan.',
    progress: (percent: number) => `${String(percent)}% complete`,
    action: 'Open my plan',
  },
} as const;
