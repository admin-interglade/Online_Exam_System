/**
 * The email events a template can be written for, and the placeholders each event supplies.
 * This is the single source of truth: validation, previews, test emails and the queue all read
 * it. A placeholder is `required` when an email of that event is not useful without it, so a
 * template must use it in both bodies before it can be activated.
 *
 * `sample` values are fictional and used only for previews and test emails.
 */
export interface PlaceholderDefinition {
  readonly name: string;
  readonly description: string;
  readonly required: boolean;
  readonly sample: string;
}

export interface EmailEventDefinition {
  readonly label: string;
  readonly description: string;
  readonly placeholders: readonly PlaceholderDefinition[];
}

const studentName = (required: boolean): PlaceholderDefinition => ({
  name: 'studentName',
  description: "The student's full name",
  required,
  sample: 'Test Student',
});
const schoolName: PlaceholderDefinition = {
  name: 'schoolName',
  description: "The student's school",
  required: false,
  sample: 'Sample Public School',
};
const examName = (required: boolean): PlaceholderDefinition => ({
  name: 'examName',
  description: 'The exam name',
  required,
  sample: 'Level 1 Exam',
});
const examLevel: PlaceholderDefinition = {
  name: 'examLevel',
  description: 'The exam level',
  required: false,
  sample: 'Level 1',
};
const examDate = (required: boolean): PlaceholderDefinition => ({
  name: 'examDate',
  description: 'The exam date, already formatted for the reader',
  required,
  sample: '15 January 2027',
});
const materialTitle: PlaceholderDefinition = {
  name: 'materialTitle',
  description: 'The title of the new study material',
  required: true,
  sample: 'Number Systems: Practice Notes',
};
const daysToExam = (required: boolean): PlaceholderDefinition => ({
  name: 'daysToExam',
  description: 'How many days are left until the exam',
  required,
  sample: '14',
});
const actionUrl: PlaceholderDefinition = {
  name: 'actionUrl',
  description: 'The link to open in the student portal',
  required: false,
  sample: 'https://portal.example.com/app/student/study-materials',
};
const reminderStep: PlaceholderDefinition = {
  name: 'reminderStep',
  description: 'Which reminder this is: 1 for the first, higher for the stronger follow-ups',
  required: false,
  sample: '1',
};
const paymentAmount: PlaceholderDefinition = {
  name: 'paymentAmount',
  description: 'The amount with its currency',
  required: true,
  sample: 'INR 1,000.00',
};
const transactionId = (required: boolean): PlaceholderDefinition => ({
  name: 'transactionId',
  description: 'The payment transaction reference',
  required,
  sample: 'TXN-SAMPLE-0001',
});

export const EMAIL_EVENTS = {
  REGISTRATION_CONFIRMATION: {
    label: 'Registration confirmation',
    description: 'Sent when a student registration is completed.',
    placeholders: [studentName(true), schoolName],
  },
  PAYMENT_SUCCESS: {
    label: 'Payment received',
    description: 'Sent when a payment succeeds.',
    placeholders: [studentName(true), paymentAmount, transactionId(true), schoolName],
  },
  PAYMENT_FAILED: {
    label: 'Payment failed',
    description: 'Sent when a payment attempt fails.',
    placeholders: [studentName(true), paymentAmount, transactionId(false), schoolName],
  },
  EXAM_SCHEDULE: {
    label: 'Exam schedule',
    description: 'Sent when an exam is scheduled or rescheduled for a student.',
    placeholders: [studentName(true), examName(true), examDate(true), examLevel, schoolName],
  },
  EXAM_RESULT: {
    label: 'Exam result',
    description: 'Sent when an exam result is published.',
    placeholders: [
      studentName(true),
      examName(true),
      examLevel,
      examDate(false),
      { name: 'score', description: 'Marks obtained', required: false, sample: '85' },
      { name: 'percentage', description: 'Percentage obtained', required: false, sample: '85%' },
      {
        name: 'resultUrl',
        description: 'Link to the result in the student portal',
        required: true,
        sample: 'https://portal.example.com/app/student/results/sample',
      },
      schoolName,
    ],
  },
  EXAM_REMINDER: {
    label: 'Exam reminder',
    description: 'Sent automatically before an exam, at the configured reminder intervals.',
    placeholders: [studentName(true), examName(true), examDate(true), examLevel, schoolName],
  },
  EXAM_SUBMISSION_RECEIPT: {
    label: 'Exam submission receipt',
    description: 'Sent once when an exam attempt is submitted, with its receipt number.',
    placeholders: [
      studentName(true),
      examName(true),
      {
        name: 'submissionId',
        description: 'The unique submission id',
        required: true,
        sample: 'a4c1f7e2-0000-4000-8000-000000000001',
      },
      {
        name: 'receiptNumber',
        description: 'The receipt number',
        required: true,
        sample: 'REC-2027-000123',
      },
      {
        name: 'submittedAt',
        description: 'When the exam was submitted, already formatted for the reader',
        required: true,
        sample: '15 January 2027, 10:55 am',
      },
      {
        name: 'submissionType',
        description: 'How it was submitted: Manual, Time expired or Proctor action',
        required: true,
        sample: 'Manual',
      },
      { name: 'answered', description: 'Answered questions', required: false, sample: '30' },
      { name: 'unanswered', description: 'Unanswered questions', required: false, sample: '5' },
      {
        name: 'markedForReview',
        description: 'Questions marked for review',
        required: false,
        sample: '3',
      },
    ],
  },
  LEVEL_ELIGIBILITY: {
    label: 'Next level eligibility',
    description:
      'Sent once when a student qualifies for the next exam level and its exam is scheduled.',
    placeholders: [
      studentName(true),
      {
        name: 'levelName',
        description: 'The level the student qualified for',
        required: true,
        sample: 'Level 2',
      },
      examName(true),
      examDate(true),
      {
        name: 'examTime',
        description: 'The exam time window, already formatted for the reader',
        required: false,
        sample: '9:00 am to 12:00 pm',
      },
      {
        name: 'durationMinutes',
        description: 'The exam duration in minutes',
        required: false,
        sample: '60',
      },
      {
        name: 'link',
        description: 'The link to the exam dashboard',
        required: false,
        sample: 'https://example.org/app/student/level-2',
      },
    ],
  },
  LEVEL3_UPDATE: {
    label: 'Level 3 exam update (student)',
    description:
      'Sent to a student about the in-person Level 3 exam: shortlist, venue, changes, admit card.',
    placeholders: [
      studentName(true),
      {
        name: 'title',
        description: 'The update headline',
        required: true,
        sample: 'Your Level 3 venue is allocated',
      },
      {
        name: 'message',
        description: 'The update text with the venue, date and time where relevant',
        required: true,
        sample: 'Venue: ABC Public School. Date: 15 December 2026. Reporting 8:30 am.',
      },
      examName(false),
      {
        name: 'link',
        description: 'The link to the Level 3 page',
        required: false,
        sample: 'https://example.org/app/student/level-3',
      },
    ],
  },
  LEVEL3_SCHOOL_UPDATE: {
    label: 'Level 3 exam update (school)',
    description:
      'Sent to the school administrators about their students in the in-person Level 3 exam.',
    placeholders: [
      {
        name: 'schoolName',
        description: 'The school',
        required: true,
        sample: 'Sample Public School',
      },
      {
        name: 'title',
        description: 'The update headline',
        required: true,
        sample: '12 students shortlisted for Level 3',
      },
      {
        name: 'message',
        description: 'The update text',
        required: true,
        sample: '12 students of your school were shortlisted for the Level 3 exam.',
      },
      examName(false),
    ],
  },
  BROADCAST_ANNOUNCEMENT: {
    label: 'Broadcast announcement',
    description: 'Sent when an administrator broadcasts an announcement to students.',
    placeholders: [
      {
        name: 'title',
        description: 'The announcement title',
        required: true,
        sample: 'Upcoming examination announcement',
      },
      {
        name: 'message',
        description: 'The announcement text',
        required: true,
        sample: 'Your examination is scheduled soon. Please check your exam details.',
      },
      studentName(false),
      schoolName,
    ],
  },
  // Optional engagement messages for students who have not qualified (docs/engagement-campaigns-api.md).
  ENGAGEMENT_NEW_MATERIAL: {
    label: 'Engagement: new study material',
    description: 'Optional message when study material they can see is published.',
    placeholders: [studentName(true), materialTitle, actionUrl, schoolName],
  },
  ENGAGEMENT_PRACTICE_REMINDER: {
    label: 'Engagement: practice reminder',
    description: 'Optional reminder to keep practising after a period without study activity.',
    placeholders: [studentName(true), reminderStep, actionUrl, schoolName],
  },
  ENGAGEMENT_NO_ACTIVITY: {
    label: 'Engagement: no recent activity',
    description: 'Optional nudge to a student with no study activity for some days.',
    placeholders: [studentName(true), reminderStep, actionUrl, schoolName],
  },
  ENGAGEMENT_REATTEMPT_UPCOMING: {
    label: 'Engagement: re-attempt coming up',
    description: 'Optional countdown before the next Level 1 re-attempt deadline or exam.',
    placeholders: [
      studentName(true),
      examName(true),
      examDate(true),
      daysToExam(true),
      actionUrl,
      schoolName,
    ],
  },
  ENGAGEMENT_REATTEMPT_REGISTRATION_OPEN: {
    label: 'Engagement: re-attempt registration open',
    description: 'Optional message when registration opens for the next Level 1 re-attempt.',
    placeholders: [studentName(true), examName(true), examDate(false), actionUrl, schoolName],
  },
} as const satisfies Record<string, EmailEventDefinition>;

export type EmailEventType = keyof typeof EMAIL_EVENTS;

export const EMAIL_EVENT_TYPES = Object.keys(EMAIL_EVENTS) as [EmailEventType, ...EmailEventType[]];

export const EMAIL_LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'Hindi' },
] as const;

export type EmailLanguage = (typeof EMAIL_LANGUAGES)[number]['code'];

export const EMAIL_LANGUAGE_CODES = EMAIL_LANGUAGES.map((language) => language.code) as [
  EmailLanguage,
  ...EmailLanguage[],
];

/** Used when no active template exists in the recipient's language. */
export const DEFAULT_EMAIL_LANGUAGE: EmailLanguage = 'en';

export function isEmailEventType(value: string): value is EmailEventType {
  return Object.hasOwn(EMAIL_EVENTS, value);
}

export function placeholdersFor(eventType: EmailEventType): readonly PlaceholderDefinition[] {
  return EMAIL_EVENTS[eventType].placeholders;
}

/** A label for any stored event type, including one removed from the catalog since. */
export function emailEventLabel(eventType: string): string {
  return isEmailEventType(eventType) ? EMAIL_EVENTS[eventType].label : eventType;
}

export function emailLanguageLabel(code: string): string {
  return EMAIL_LANGUAGES.find((language) => language.code === code)?.label ?? code;
}

/** Sample values for every placeholder of an event (previews and test emails). */
export function sampleDataFor(eventType: EmailEventType): Record<string, string> {
  return Object.fromEntries(
    placeholdersFor(eventType).map((placeholder) => [placeholder.name, placeholder.sample]),
  );
}
