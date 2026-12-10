/**
 * Exam scheduling (CONFIRMED: oes-backend docs/exam-scheduling-api.md). Paths are relative to
 * VITE_API_BASE_URL (`…/api/v1`). Templates for the event form come from the exam template
 * endpoints (`usable-versions`), not from here.
 */
const events = '/admin/exam-events';
const event = (id: string) => `${events}/${encodeURIComponent(id)}`;

export const EXAM_SCHEDULING_ENDPOINTS = {
  /** GET: categories, levels, allocation modes, phases, time zone and limits. */
  options: `${events}/options`,
  /** GET (list) and POST (create a draft event). */
  events,
  /** GET, PUT. */
  event,
  /** POST { expectedUpdatedAt }: DRAFT → scheduled. */
  schedule: (id: string) => `${event(id)}/schedule`,
  /** POST: reschedule (or preview the impact with `preview: true`). */
  reschedule: (id: string) => `${event(id)}/reschedule`,
  /** POST { reason, expectedUpdatedAt }. */
  cancel: (id: string) => `${event(id)}/cancel`,
  /** POST: add a slot. */
  slots: (id: string) => `${event(id)}/slots`,
  /** PUT, DELETE. */
  slot: (id: string, slotId: string) => `${event(id)}/slots/${encodeURIComponent(slotId)}`,
  /** GET: the event category's student pool with eligibility. */
  eligibleStudents: (id: string) => `${event(id)}/eligible-students`,
  /** POST { studentIds }: assigns, all or nothing. */
  assign: (id: string, slotId: string) =>
    `${event(id)}/slots/${encodeURIComponent(slotId)}/assignments`,
  /** POST { slotId }. */
  moveAssignment: (id: string, registrationId: string) =>
    `${event(id)}/assignments/${encodeURIComponent(registrationId)}/move`,
  /** GET: the event's registrations. */
  assignments: (id: string) => `${event(id)}/assignments`,
  /** GET: schedule-change log. */
  history: (id: string) => `${event(id)}/history`,
} as const;

const studentEvents = '/student/exam-events';

export const STUDENT_EXAM_EVENT_ENDPOINTS = {
  /** GET: events the signed-in student may see. */
  events: studentEvents,
  /** GET: one event with its slots. */
  event: (id: string) => `${studentEvents}/${encodeURIComponent(id)}`,
  /** POST { slotId }: self-select a slot. */
  register: (id: string) => `${studentEvents}/${encodeURIComponent(id)}/registration`,
} as const;
