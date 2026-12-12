import { type PublicExamSchedule } from '@/types/public-site';
import { formatZonedDate } from '@/utils/date-time';

/**
 * Where "View Live Ranking" leads. No public ranking screen exists yet, so it stays null and the
 * button is not rendered: never a link to a page that cannot show a ranking (M19). Set it to the
 * ranking route once that feature is registered.
 */
export const PUBLIC_RANKING_PATH: string | null = null;

/** What the leaderboard badge says about when the competition opens. */
export type CompetitionOpening =
  { kind: 'live' } | { kind: 'upcoming'; startsAt: string; timeZone: string } | { kind: 'unknown' };

/**
 * From the backend's published schedules: `live` while any exam window is open, otherwise the
 * earliest exam that has not started yet, otherwise `unknown`. Never a hardcoded date, so the
 * page cannot advertise an opening that has already passed.
 */
export function competitionOpening(
  schedules: readonly PublicExamSchedule[] | null | undefined,
  now: Date = new Date(),
): CompetitionOpening {
  const time = now.getTime();
  const current = (schedules ?? []).filter((exam) => exam.status !== 'completed');
  if (
    current.some(
      (exam) => Date.parse(exam.examStartsAt) <= time && time < Date.parse(exam.examEndsAt),
    )
  ) {
    return { kind: 'live' };
  }
  const next = current
    .filter((exam) => Date.parse(exam.examStartsAt) > time)
    .sort((a, b) => Date.parse(a.examStartsAt) - Date.parse(b.examStartsAt))[0];
  return next
    ? { kind: 'upcoming', startsAt: next.examStartsAt, timeZone: next.timeZone }
    : { kind: 'unknown' };
}

/** Badge wording for an opening, e.g. "Opens 15 Dec 2026". */
export function openingText(opening: CompetitionOpening, locale?: string): string {
  switch (opening.kind) {
    case 'live':
      return 'Competition under way';
    case 'upcoming':
      return `Opens ${formatZonedDate(opening.startsAt, opening.timeZone, locale)}`;
    case 'unknown':
      return 'Dates announced soon';
  }
}
