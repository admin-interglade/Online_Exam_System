import type { AppModule } from '../module.types.js';

import { examEventsController } from './exam-events.controller.js';
import { studentExamEventsController } from './student-exam-events.controller.js';

/**
 * Exam scheduling (ADR 0021): events, slots, assignment, reschedule and cancel for admins at
 * `/api/v1/admin/exam-events`. An exam event is a row of `exams`; this module owns
 * `exam_slots` and `exam_schedule_changes` and the slot columns of `exam_registrations`.
 */
export const examEventsModule: AppModule = {
  name: 'exam-events',
  prefix: '/admin/exam-events',
  routes: examEventsController,
};

/** The student's side: their events and slot self-selection, `/api/v1/student/exam-events`. */
export const studentExamEventsModule: AppModule = {
  name: 'student-exam-events',
  prefix: '/student/exam-events',
  routes: studentExamEventsController,
};

export {
  derivePhase,
  type Phase,
  type RegistrationState,
  registrationStateOf,
} from './exam-scheduling.rules.js';
