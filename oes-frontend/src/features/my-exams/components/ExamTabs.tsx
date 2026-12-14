import { type ReactNode } from 'react';

import { Tabs } from '@/components/common/Tabs';
import { type MyExamsTab } from '@/types/my-exams';

import { COPY } from '../my-exams-model';

/** Upcoming Exams / Past Exams. Only the selected tab's content is rendered (and fetched). */
export function ExamTabs({
  value,
  onChange,
  children,
}: {
  value: MyExamsTab;
  onChange: (tab: MyExamsTab) => void;
  children: ReactNode;
}) {
  return (
    <Tabs
      aria-label="My exams"
      value={value}
      onChange={(next) => onChange(next === 'past' ? 'past' : 'upcoming')}
      items={[
        { value: 'upcoming', label: COPY.tabs.upcoming, content: children },
        { value: 'past', label: COPY.tabs.past, content: children },
      ]}
    />
  );
}
