/**
 * Public surface of the exams module. Exam management routes come with their own ticket; the
 * public website reads published schedules through `ExamsService`.
 */
export { activeExamAttemptDeadline } from './exam-session-policy.js';
export { type PublicScheduleFilter } from './exams.repository.js';
export { ExamsService, type PublicExamRef, type PublicExamSchedule } from './exams.service.js';
export {
  PUBLIC_EXAM_STATUSES,
  type PublicExamStatus,
  publicExamStatus,
} from './public-schedule.js';
