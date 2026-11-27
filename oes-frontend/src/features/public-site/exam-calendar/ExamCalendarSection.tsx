import { useMemo, useState } from 'react';
import { CalendarX2, FilterX } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { Section } from '@/components/marketing/Section';
import { PUBLIC_SAMPLE_DATA, useExamSchedules } from '@/hooks/use-public-site-queries';
import { type PublicExamSchedule } from '@/types/public-site';

import { SampleDataNotice } from '../components/SampleDataNotice';
import {
  applyFilters,
  type CalendarFilters,
  DEFAULT_FILTERS,
  getFilterOptions,
  groupByMonth,
} from './calendar-view';
import { ExamCalendarFilters } from './ExamCalendarFilters';
import { ExamScheduleCard } from './ExamScheduleCard';

import styles from './ExamCalendar.module.css';

export interface ExamCalendarSectionProps {
  headingLevel?: 1 | 2;
}

/**
 * Public exam calendar: published schedules only, with statuses and registration CTAs exactly
 * as the backend reports them. No dates or rules are hardcoded here.
 */
export function ExamCalendarSection({ headingLevel = 2 }: ExamCalendarSectionProps) {
  return (
    <Section
      id="exam-calendar"
      eyebrow="Exam calendar"
      title="Upcoming examinations"
      description="Exam windows and registration deadlines at a glance. All dates and times are shown in each exam's official time zone."
      headingLevel={headingLevel}
    >
      <div className={styles.content}>
        {PUBLIC_SAMPLE_DATA.examSchedules && <SampleDataNotice subject="exam schedules" />}
        <CalendarContent headingLevel={headingLevel} />
      </div>
    </Section>
  );
}

function CalendarContent({ headingLevel }: { headingLevel: 1 | 2 }) {
  const { data, isPending, isError, refetch, isFetching } = useExamSchedules();

  if (isPending) {
    return (
      <div aria-busy="true" aria-label="Loading exam calendar" className={styles.grid}>
        {[0, 1, 2, 3].map((key) => (
          <Skeleton key={key} variant="block" height="var(--size-hero-visual)" />
        ))}
      </div>
    );
  }

  if (isError) {
    return (
      <ErrorState
        title="We couldn't load the exam calendar"
        message="Please check your connection and try again."
        onRetry={() => void refetch()}
        retrying={isFetching}
      />
    );
  }

  if (!data || data.length === 0) {
    return (
      <EmptyState
        icon={CalendarX2}
        title="No examinations are scheduled yet"
        description="New exam dates and registration deadlines will be published here. Please check back soon."
      />
    );
  }

  return <CalendarList schedules={data} headingLevel={headingLevel} />;
}

function CalendarList({
  schedules,
  headingLevel,
}: {
  schedules: PublicExamSchedule[];
  headingLevel: 1 | 2;
}) {
  const MonthHeading = `h${headingLevel + 1}` as 'h2' | 'h3';
  const [filters, setFilters] = useState<CalendarFilters>(DEFAULT_FILTERS);
  const options = useMemo(() => getFilterOptions(schedules), [schedules]);
  const groups = useMemo(
    () => groupByMonth(applyFilters(schedules, filters)),
    [schedules, filters],
  );
  const shown = groups.reduce((total, group) => total + group.schedules.length, 0);

  return (
    <>
      <div className={styles.toolbarRow}>
        <ExamCalendarFilters
          filters={filters}
          levelOptions={options.levels}
          categoryOptions={options.categories}
          onChange={setFilters}
        />
        <p role="status" className={styles.count}>
          Showing {shown} of {schedules.length}{' '}
          {schedules.length === 1 ? 'examination' : 'examinations'}
        </p>
      </div>

      {groups.length === 0 ? (
        <EmptyState
          icon={FilterX}
          title="No examinations match these filters"
          description="Try a different level or category."
          action={
            <Button
              variant="secondary"
              onClick={() => {
                setFilters({ ...DEFAULT_FILTERS, sort: filters.sort });
              }}
            >
              Clear filters
            </Button>
          }
        />
      ) : (
        <div className={styles.months}>
          {groups.map((group) => (
            <section
              key={group.key}
              aria-labelledby={`month-${group.key}`}
              className={styles.month}
            >
              <MonthHeading id={`month-${group.key}`} className={styles.monthTitle}>
                {group.label}
              </MonthHeading>
              <ul className={styles.grid}>
                {group.schedules.map((schedule) => (
                  <li key={schedule.id} className={styles.item}>
                    <ExamScheduleCard
                      schedule={schedule}
                      headingLevel={headingLevel === 1 ? 3 : 4}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
