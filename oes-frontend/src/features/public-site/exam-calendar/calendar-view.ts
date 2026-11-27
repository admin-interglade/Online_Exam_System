import { type PublicExamSchedule, type PublicReference } from '@/types/public-site';
import { type Option } from '@/types/ui';
import { getZonedMonth } from '@/utils/date-time';

export type SortOrder = 'soonest' | 'latest';

export interface CalendarFilters {
  levelId: string | null;
  categoryId: string | null;
  sort: SortOrder;
}

export interface MonthGroup {
  key: string;
  label: string;
  schedules: PublicExamSchedule[];
}

export const DEFAULT_FILTERS: CalendarFilters = {
  levelId: null,
  categoryId: null,
  sort: 'soonest',
};

export const SORT_OPTIONS: readonly Option<SortOrder>[] = [
  { value: 'soonest', label: 'Exam date: soonest first' },
  { value: 'latest', label: 'Exam date: latest first' },
];

function uniqueOptions(references: PublicReference[]): Option[] {
  const seen = new Map<string, string>();
  for (const { id, name } of references) if (!seen.has(id)) seen.set(id, name);
  return Array.from(seen, ([value, label]) => ({ value, label }));
}

/** Filter choices come from the published data itself, never from a hardcoded list. */
export function getFilterOptions(schedules: PublicExamSchedule[]) {
  return {
    levels: uniqueOptions(schedules.map((schedule) => schedule.level)).sort((a, b) =>
      a.label.localeCompare(b.label, undefined, { numeric: true }),
    ),
    categories: uniqueOptions(schedules.flatMap((schedule) => schedule.categories)),
  };
}

/** An exam with no category restriction is open to every category, so it always matches. */
function matchesCategory(schedule: PublicExamSchedule, categoryId: string | null): boolean {
  return (
    !categoryId ||
    schedule.categories.length === 0 ||
    schedule.categories.some((category) => category.id === categoryId)
  );
}

export function applyFilters(
  schedules: PublicExamSchedule[],
  { levelId, categoryId, sort }: CalendarFilters,
): PublicExamSchedule[] {
  const direction = sort === 'soonest' ? 1 : -1;
  return schedules
    .filter((schedule) => !levelId || schedule.level.id === levelId)
    .filter((schedule) => matchesCategory(schedule, categoryId))
    .sort(
      (a, b) =>
        direction * (Date.parse(a.examStartsAt) - Date.parse(b.examStartsAt)) ||
        a.name.localeCompare(b.name),
    );
}

/** Groups already-sorted schedules by the month their exam starts, in each exam's zone. */
export function groupByMonth(schedules: PublicExamSchedule[], locale?: string): MonthGroup[] {
  const groups: MonthGroup[] = [];
  for (const schedule of schedules) {
    const { key, label } = getZonedMonth(schedule.examStartsAt, schedule.timeZone, locale);
    const last = groups.at(-1);
    if (last?.key === key) last.schedules.push(schedule);
    else groups.push({ key, label, schedules: [schedule] });
  }
  return groups;
}
