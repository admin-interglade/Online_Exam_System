import { type AttemptResult, type ReattemptRegistrationStatus } from '@/types/reattempt';

/**
 * All student-facing copy of the Level 1 re-attempt page. The tone is encouraging: a
 * test (`reattempt-content.test.ts`) scans every string for discouraging words. The server's own
 * `message` is shown for a reason; the text here only adds supporting guidance.
 */
export const REATTEMPT_CONTENT = {
  pageTitle: 'Ready for another attempt?',
  navLabel: 'Next attempt',
  intro: 'Every attempt builds on the last one. Here is where you stand and what comes next.',
  loading: 'Checking your options',
  loadError: {
    title: "We couldn't check your options",
    message: 'Check your connection and try again.',
  },

  resultLabels: {
    QUALIFIED: 'Qualified',
    NOT_QUALIFIED: 'Not qualified yet',
    DISQUALIFIED: 'Disqualified',
    PENDING: 'Result pending',
  } satisfies Record<AttemptResult, string>,

  eligible: {
    title: 'You can register for another attempt',
    subtitle: 'A new Level 1 exam is open for you. Take it when you feel ready.',
    previous: 'Your last attempt',
    previousScore: (percentage: number) => `${String(Math.round(percentage * 10) / 10)}%`,
    nextExam: 'Your next exam',
    examDate: 'Exam date',
    registrationDeadline: 'Register by',
    attempts: 'Attempts',
    attemptsUsed: (used: number, max: number, remaining: number) =>
      `${String(used)} of ${String(max)} used, ${String(remaining)} remaining`,
    fee: 'Registration fee',
    free: 'Free',
    cyclesTitle: 'Choose your exam',
    cycleLegend: 'Available exams',
    cycleDetail: (date: string, deadline: string) => `Exam on ${date} - register by ${deadline}`,
    cycleClosed: 'Registration is not open yet',
    cyclesLoadError: 'We could not load the other exam dates, so the default exam is shown.',
    register: 'Register for Next Attempt',
    registering: 'Registering',
    confirmTitle: 'Register for your next attempt?',
    confirmFree: (exam: string) => `We will save your place in ${exam}. There is no fee.`,
    confirmLabel: 'Yes, register me',
    cancelLabel: 'Not now',
  },

  /** Supporting copy per reason; the server's message is shown above it. */
  notEligible: {
    COOLING_PERIOD_NOT_COMPLETED: {
      title: 'Your next attempt opens soon',
      support: 'A short break helps new learning settle in. Use the time to practise.',
      dated: (date: string) => `Your next attempt opens on ${date}.`,
    },
    MAX_ATTEMPTS_REACHED: {
      title: "You've used all your attempts",
      support:
        'You have given this exam your best effort. Your results and study materials stay available.',
    },
    ALREADY_QUALIFIED: {
      title: "You're on to the next level",
      support: 'You have already qualified, so another Level 1 attempt is not needed.',
      action: 'Go to Level 2',
    },
    ADMIN_APPROVAL_REQUIRED: {
      title: 'Approval is needed first',
      support: 'Your school or the exam team will review your request and let you know.',
    },
    NO_ELIGIBLE_CYCLE: {
      title: 'No exam is open right now',
      support:
        'We will notify you when the next Level 1 exam opens. Practising in the meantime helps.',
    },
    ACTIVE_REGISTRATION_EXISTS: {
      title: 'You already have a registration',
      support: 'Finish it below to be ready for your exam.',
    },
    NO_PREVIOUS_ATTEMPT: {
      title: 'Your first attempt comes first',
      support:
        'Once you have taken Level 1 and your result is published, your options appear here.',
    },
    RESULT_NOT_PUBLISHED: {
      title: 'Your result is on its way',
      support: 'As soon as it is published, you will see your options here.',
    },
    UNKNOWN: {
      title: 'Another attempt is not available yet',
      support: 'Check back soon, or open your exam history to see where you stand.',
    },
  },
  history: { link: 'See my exam history', studyLink: 'See my improvement plan' },

  registration: {
    pendingTitle: 'Complete your payment',
    pendingMessage: 'Your place is held. Finish the payment to confirm your registration.',
    continuePayment: 'Continue to payment',
    paying: 'Opening payment',
    confirmingTitle: 'Confirming your payment',
    confirmingMessage:
      'This usually takes a few seconds. You can stay on this page; we will update it for you.',
    paymentIssueTitle: 'Your payment did not go through',
    paymentIssueMessage: 'No problem. Your place is still held. You can try the payment again.',
    retryPayment: 'Try payment again',
    registeredTitle: "You're registered for your next attempt",
    registeredMessage: (exam: string, attemptNumber: number) =>
      `You are registered for ${exam} (attempt ${String(attemptNumber)}). Good luck!`,
    examAccess: 'Your exam opens at its scheduled time. Check the exam events for details.',
    examsLink: 'See my exam events',
    completedTitle: 'You have taken this exam',
    completedMessage: 'Your result will appear in your exam history once it is published.',
    cancelledTitle: 'This registration was cancelled',
    cancelledMessage: 'You can register again below if another exam is open.',
    attemptNumber: 'Attempt',
    exam: 'Exam',
    status: 'Status',
    statusLabels: {
      PENDING_PAYMENT: 'Payment pending',
      REGISTERED: 'Registered',
      CANCELLED: 'Cancelled',
      PAYMENT_FAILED: 'Payment not completed',
      EXAM_COMPLETED: 'Exam taken',
    } satisfies Record<ReattemptRegistrationStatus, string>,
    loading: 'Loading your registration',
    loadError: 'We could not load your registration. Please refresh the page.',
  },

  notices: {
    cancelled:
      'The payment window was closed. Your place is still held; continue when you are ready.',
    declined: 'The payment did not go through. You can try again.',
    unconfirmed:
      'We could not confirm your payment yet. If money was taken, this page updates by itself shortly.',
    gatewayUnavailable: 'The payment window could not open. Please try again in a moment.',
    notEligible: 'You can no longer register for this exam. Your options have been refreshed.',
    closed: 'Registration for this exam has closed. Your options have been refreshed.',
    notPayable: 'This registration does not need a payment any more. We refreshed it for you.',
    registerError: 'We could not complete your registration. Please try again.',
  },
} as const;
