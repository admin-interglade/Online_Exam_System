/** Wire-format samples of the re-attempt responses, shared by parser and page tests. */

export const RAW_FEE = { amount: 0, currency: 'INR', required: false, free: true };
export const RAW_PAID_FEE = { amount: '500.00', currency: 'INR', required: true, free: false };

export const RAW_NEXT_EXAM = {
  examId: 'exam-2',
  name: 'Level 1 Mathematics Olympiad, Cycle 2',
  examDate: '2027-01-10',
  registrationOpensAt: '2026-12-01T00:00:00Z',
  registrationDeadline: '2027-01-05T18:29:59Z',
};

export const RAW_ELIGIBLE = {
  eligible: true,
  reasonCode: null,
  message: null,
  previousAttempts: 1,
  maxAttempts: 3,
  remainingAttempts: 2,
  coolingPeriod: { requiredDays: 30, completedDays: 45, eligibleFrom: '2026-11-01' },
  lastAttempt: {
    attemptNumber: 1,
    examName: 'Level 1 Mathematics Olympiad',
    attemptDate: '2026-10-02T09:00:00Z',
    scorePercentage: 48.5,
    result: 'NOT_QUALIFIED',
  },
  nextEligibleExam: RAW_NEXT_EXAM,
  fee: RAW_FEE,
  activeRegistration: null,
  ruleVersion: 2,
};

export const RAW_NOT_ELIGIBLE = {
  ...RAW_ELIGIBLE,
  eligible: false,
  reasonCode: 'COOLING_PERIOD_NOT_COMPLETED',
  message: 'You can register for the next exam after 1 December 2026.',
  coolingPeriod: { requiredDays: 30, completedDays: 10, eligibleFrom: '2026-12-01' },
  nextEligibleExam: null,
};

export const RAW_CYCLE = {
  examId: 'exam-2',
  name: 'Level 1 Mathematics Olympiad, Cycle 2',
  examDate: '2027-01-10',
  startsAt: '2027-01-10T09:00:00Z',
  registrationOpensAt: '2026-12-01T00:00:00Z',
  registrationDeadline: '2027-01-05T18:29:59Z',
  registrationOpen: true,
  fee: RAW_FEE,
  eligible: true,
};

export const RAW_PAYMENT = {
  paymentId: 'PAY-9',
  orderId: 'order_9',
  amount: 500,
  currency: 'INR',
  gatewayKey: 'key_test',
};

export const RAW_REGISTERED = {
  registrationId: 'reg-1',
  attemptNumber: 2,
  examId: 'exam-2',
  examName: 'Level 1 Mathematics Olympiad, Cycle 2',
  paymentRequired: false,
  status: 'REGISTERED',
  payment: null,
};

export const RAW_PENDING = {
  ...RAW_REGISTERED,
  paymentRequired: true,
  status: 'PENDING_PAYMENT',
  payment: RAW_PAYMENT,
};

export const RAW_REGISTRATION_STATUS = {
  registrationId: 'reg-1',
  examId: 'exam-2',
  examName: 'Level 1 Mathematics Olympiad, Cycle 2',
  attemptNumber: 2,
  registrationType: 'REATTEMPT',
  status: 'REGISTERED',
  paymentStatus: 'NOT_REQUIRED',
  examAccess: true,
  amount: null,
  registeredAt: '2026-12-12T08:00:00Z',
};

export const RAW_HISTORY = [
  {
    attemptNumber: 1,
    registrationId: 'reg-0',
    examId: 'exam-1',
    examName: 'Level 1 Mathematics Olympiad',
    attemptDate: '2026-10-02T09:00:00Z',
    attemptId: 'att-1',
    status: 'COMPLETED',
    score: 24,
    percentage: 48.5,
    result: 'NOT_QUALIFIED',
    resultPublished: true,
    rank: 120,
  },
  {
    attemptNumber: 2,
    registrationId: 'reg-1',
    examId: 'exam-2',
    examName: 'Level 1 Mathematics Olympiad, Cycle 2',
    attemptDate: '2027-01-10T09:00:00Z',
    attemptId: 'att-2',
    status: 'COMPLETED',
    score: 30,
    percentage: 60,
    result: 'QUALIFIED',
    resultPublished: false,
    rank: 12,
  },
];

export const RAW_RULE = {
  ruleId: 'rule-2',
  version: 2,
  source: 'LEVEL',
  examId: null,
  maxAttempts: 3,
  coolingPeriodDays: 30,
  minimumGapDays: 0,
  eligibilityCycleMode: 'NEXT_CYCLE',
  reattemptFee: '0.00',
  freeReattempt: true,
  questionReusePolicy: 'EXCLUDE_PREVIOUSLY_SEEN',
  reuseFallback: 'STRICT_EXCLUSION',
  limitedReuseCount: 0,
  autoEligibleAfterFail: true,
  effectiveFrom: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
  updatedBy: 'Portal Admin',
};
