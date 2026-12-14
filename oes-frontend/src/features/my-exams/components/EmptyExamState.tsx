import { CalendarX, History, SearchX } from 'lucide-react';

import { EmptyState } from '@/components/feedback/EmptyState';
import { type MyExamsTab } from '@/types/my-exams';

import { COPY } from '../my-exams-model';

/** The empty list of a tab; with filters applied it says so instead. */
export function EmptyExamState({ tab, filtered }: { tab: MyExamsTab; filtered: boolean }) {
  if (filtered) {
    return (
      <EmptyState
        icon={SearchX}
        title={COPY.emptyFiltered.title}
        description={COPY.emptyFiltered.message}
      />
    );
  }
  if (tab === 'past') {
    return (
      <EmptyState
        icon={History}
        title={COPY.emptyPast.title}
        description={COPY.emptyPast.message}
      />
    );
  }
  return (
    <EmptyState
      icon={CalendarX}
      title={COPY.emptyUpcoming.title}
      description={
        <>
          {COPY.emptyUpcoming.message}
          <br />
          {COPY.emptyUpcoming.hint}
        </>
      }
    />
  );
}
