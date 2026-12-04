import { formatDateRange } from '@/features/dashboards/student/student-dashboard-model';
import { type DashboardUpcomingExam } from '@/types/student-dashboard';

/** The competition a payment is for, as the payment screens show it. */
export interface CompetitionSummary {
  title: string;
  /** "2 October — 10 October", in the exam's time zone. */
  dates: string;
}

/** From the dashboard's upcoming exam (the competition the student enrolled in), if any. */
export function toCompetitionSummary(
  exam: DashboardUpcomingExam | null | undefined,
): CompetitionSummary | null {
  return exam
    ? { title: exam.title, dates: formatDateRange(exam.startsAt, exam.endsAt, exam.timeZone) }
    : null;
}
